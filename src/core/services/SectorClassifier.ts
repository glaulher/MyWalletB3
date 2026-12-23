import { BesstPillar } from '../entities/FundamentalTypes.ts';

interface BesstRule {
  pillar: BesstPillar;
  keywords: string[];
}

const BESST_RULES: BesstRule[] = [
  {
    pillar: 'insurance',
    keywords: ['seguro', 'seguradora', 'previdencia', 'insurance'],
  },
  {
    pillar: 'sanitation',
    keywords: ['saneamento', 'agua e saneamento', 'water utilities'],
  },
  {
    pillar: 'energy',
    keywords: ['energia eletrica', 'electric', 'eletricidade', 'energia'],
  },
  {
    pillar: 'telecom',
    keywords: ['telecom', 'telecomunicacoes', 'telecommunications'],
  },
  {
    pillar: 'banks',
    keywords: ['banco', 'intermediarios financeiros', 'bank'],
  },
];

const NON_BESST_EXCLUSIONS = [
  'exploracao, refino e distribuicao',
  'petroleo',
  'oil',
  'gas e biocombustiveis',
];

export class SectorClassifier {
  /**
   * Normalizes text to lowercase ASCII without diacritics for deterministic sector matching.
   */
  static normalizeText(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  /**
   * Maps a stock's sector and subsector to its Barsi BESST pillar, or null if outside BESST.
   */
  static classifyBesst(sector: string, subsector: string = ''): BesstPillar | null {
    const normalizedSubsector = this.normalizeText(subsector);
    const normalizedSector = this.normalizeText(sector);
    const combined = `${normalizedSubsector} ${normalizedSector}`.trim();

    if (!combined) {
      return null;
    }

    if (NON_BESST_EXCLUSIONS.some((term) => combined.includes(term))) {
      return null;
    }

    // Check subsector first because broad sectors like "Finance" or "Utilities" contain mixed industries.
    if (normalizedSubsector) {
      for (const rule of BESST_RULES) {
        if (rule.keywords.some((kw) => normalizedSubsector.includes(kw))) {
          return rule.pillar;
        }
      }
    }

    for (const rule of BESST_RULES) {
      if (rule.keywords.some((kw) => normalizedSector.includes(kw))) {
        return rule.pillar;
      }
    }

    return null;
  }

  /**
   * Returns a clean Brazilian-friendly display label for grouping stocks by sector.
   */
  static normalizeSectorLabel(sector: string, subsector: string = ''): string {
    const cleanSub = subsector.trim();
    const cleanSec = sector.trim();
    if (cleanSub) return cleanSub;
    if (cleanSec) return cleanSec;
    return 'Não classificado';
  }
}
