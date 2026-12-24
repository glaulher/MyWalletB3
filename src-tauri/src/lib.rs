use encoding_rs::WINDOWS_1252;
use scraper::{Html, Selector};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawFundamentusRow {
    pub ticker: String,
    pub price: String,
    pub pe: String,
    pub pb: String,
    pub ev_ebitda: String,
    pub dividend_yield: String,
    pub net_margin: String,
    pub roic: String,
    pub roe: String,
    pub daily_liquidity: String,
    pub net_debt_to_equity: String,
    pub revenue_growth_5y: String,
}

const DESKTOP_USER_AGENT: &str =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const YAHOO_HOSTS: [&str; 2] = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

pub struct YahooHttpClient(pub reqwest::Client);

pub fn sanitize_yahoo_symbol(raw: &str) -> Result<String, String> {
    let normalized = raw.trim().to_uppercase();
    if normalized.is_empty()
        || normalized.len() > 20
        || !normalized
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '=')
    {
        return Err(format!("Invalid ticker symbol: {}", raw));
    }
    Ok(normalized)
}

pub fn build_yahoo_chart_url(host: &str, symbol: &str) -> String {
    format!(
        "https://{}/v8/finance/chart/{}?interval=1d&range=1d",
        host, symbol
    )
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[tauri::command]
async fn fetch_yahoo_chart_raw(
    symbol: String,
    client: tauri::State<'_, YahooHttpClient>,
) -> Result<serde_json::Value, String> {
    let clean_symbol = sanitize_yahoo_symbol(&symbol)?;
    let mut last_err = String::from("No Yahoo endpoints responded");

    for host in YAHOO_HOSTS {
        let url = build_yahoo_chart_url(host, &clean_symbol);
        let response = match client
            .0
            .get(&url)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                last_err = format!("{} request failed: {}", host, err);
                continue;
            }
        };

        if !response.status().is_success() {
            last_err = format!("{} returned HTTP {}", host, response.status());
            continue;
        }

        let body = match response.text().await {
            Ok(text) => text,
            Err(err) => {
                last_err = format!("{} body read failed: {}", host, err);
                continue;
            }
        };

        match serde_json::from_str::<serde_json::Value>(&body) {
            Ok(json) => return Ok(json),
            Err(err) => {
                last_err = format!("{} invalid JSON: {}", host, err);
                continue;
            }
        }
    }

    Err(last_err)
}

#[tauri::command]
async fn fetch_b3_fundamentals_raw() -> Result<Vec<RawFundamentusRow>, String> {
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let response = client
        .get("https://www.fundamentus.com.br/resultado.php")
        .send()
        .await
        .map_err(|e| format!("Failed to fetch fundamentals: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("Unexpected HTTP status: {}", response.status()));
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Failed to read response bytes: {}", e))?;

    let (decoded_html, _, _) = WINDOWS_1252.decode(&bytes);
    parse_fundamentus_html(&decoded_html)
}

pub fn parse_fundamentus_html(decoded_html: &str) -> Result<Vec<RawFundamentusRow>, String> {
    let document = Html::parse_document(decoded_html);

    let row_selector =
        Selector::parse("table#resultado tbody tr").map_err(|e| format!("Selector error: {:?}", e))?;
    let cell_selector =
        Selector::parse("td").map_err(|e| format!("Cell selector error: {:?}", e))?;

    let mut rows = Vec::new();
    for tr in document.select(&row_selector) {
        let cells: Vec<String> = tr
            .select(&cell_selector)
            .map(|td| td.text().collect::<Vec<_>>().join(" ").trim().to_string())
            .collect();

        if cells.len() >= 22 {
            rows.push(RawFundamentusRow {
                ticker: cells[0].clone(),
                price: cells[1].clone(),
                pe: cells[2].clone(),
                pb: cells[3].clone(),
                dividend_yield: cells[5].clone(),
                ev_ebitda: cells[11].clone(),
                net_margin: cells[14].clone(),
                roic: cells[16].clone(),
                roe: cells[17].clone(),
                daily_liquidity: cells[18].clone(),
                net_debt_to_equity: cells[20].clone(),
                revenue_growth_5y: cells[21].clone(),
            });
        }
    }

    if rows.is_empty() {
        return Err("No fundamental rows extracted from source".to_string());
    }

    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_fundamentus_row_and_skips_incomplete_rows() {
        let html = r#"
          <table id="resultado">
            <tbody>
              <tr><td>SHORT</td><td>10,00</td></tr>
              <tr>
                <td>PETR4</td><td>38,50</td><td>4,20</td><td>1,15</td>
                <td>0</td><td>14,50%</td><td>0</td><td>0</td>
                <td>0</td><td>0</td><td>0</td><td>3,10</td>
                <td>0</td><td>0</td><td>18,00%</td><td>0</td>
                <td>20,50%</td><td>28,40%</td><td>1.500.000.000,00</td><td>0</td>
                <td>0,75</td><td>12,30%</td>
              </tr>
            </tbody>
          </table>
        "#;

        let rows = parse_fundamentus_html(html).expect("should parse valid row");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].ticker, "PETR4");
        assert_eq!(rows[0].price, "38,50");
        assert_eq!(rows[0].pe, "4,20");
        assert_eq!(rows[0].pb, "1,15");
        assert_eq!(rows[0].dividend_yield, "14,50%");
        assert_eq!(rows[0].ev_ebitda, "3,10");
        assert_eq!(rows[0].net_margin, "18,00%");
        assert_eq!(rows[0].roic, "20,50%");
        assert_eq!(rows[0].roe, "28,40%");
        assert_eq!(rows[0].daily_liquidity, "1.500.000.000,00");
        assert_eq!(rows[0].net_debt_to_equity, "0,75");
        assert_eq!(rows[0].revenue_growth_5y, "12,30%");
    }

    #[test]
    fn returns_error_when_no_rows_found() {
        let err = parse_fundamentus_html("<table id=\"resultado\"><tbody></tbody></table>")
            .expect_err("empty table should fail");
        assert!(err.contains("No fundamental rows extracted"));
    }

    #[test]
    fn sanitizes_and_builds_yahoo_chart_url() {
        let sym = sanitize_yahoo_symbol(" petr4.sa ").expect("valid ticker");
        assert_eq!(sym, "PETR4.SA");
        assert_eq!(
            build_yahoo_chart_url("query1.finance.yahoo.com", &sym),
            "https://query1.finance.yahoo.com/v8/finance/chart/PETR4.SA?interval=1d&range=1d"
        );
        assert!(sanitize_yahoo_symbol("PETR4?foo=bar").is_err());
        assert!(sanitize_yahoo_symbol("").is_err());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let yahoo_client = reqwest::Client::builder()
        .user_agent(DESKTOP_USER_AGENT)
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .expect("Failed to create Yahoo HTTP client");

    tauri::Builder::default()
        .manage(YahooHttpClient(yahoo_client))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            greet,
            fetch_b3_fundamentals_raw,
            fetch_yahoo_chart_raw
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
