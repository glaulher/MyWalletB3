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

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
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
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![greet, fetch_b3_fundamentals_raw])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
