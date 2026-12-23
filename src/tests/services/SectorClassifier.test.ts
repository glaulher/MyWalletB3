import { describe, expect, it } from 'bun:test';
import { SectorClassifier } from '../../core/services/SectorClassifier.ts';

describe('SectorClassifier', () => {
  it('should classify banking sectors into BESST banks pillar', () => {
    expect(SectorClassifier.classifyBesst('Finance', 'Bancos Diversificados')).toBe('banks');
    expect(SectorClassifier.classifyBesst('Financeiro', 'Bancos')).toBe('banks');
    expect(SectorClassifier.classifyBesst('Intermediários Financeiros', '')).toBe('banks');
  });

  it('should classify electric energy sectors into BESST energy pillar', () => {
    expect(SectorClassifier.classifyBesst('Utilities', 'Energia Elétrica')).toBe('energy');
    expect(SectorClassifier.classifyBesst('Utilidade Pública', 'Energia Eletrica')).toBe('energy');
    expect(SectorClassifier.classifyBesst('Electric Utilities', '')).toBe('energy');
  });

  it('should classify sanitation sectors into BESST sanitation pillar', () => {
    expect(SectorClassifier.classifyBesst('Utilities', 'Água e Saneamento')).toBe('sanitation');
    expect(SectorClassifier.classifyBesst('Saneamento', '')).toBe('sanitation');
  });

  it('should classify insurance sectors into BESST insurance pillar', () => {
    expect(SectorClassifier.classifyBesst('Finance', 'Seguros')).toBe('insurance');
    expect(SectorClassifier.classifyBesst('Previdência e Seguros', '')).toBe('insurance');
    expect(SectorClassifier.classifyBesst('Seguradoras', '')).toBe('insurance');
  });

  it('should classify telecom sectors into BESST telecom pillar', () => {
    expect(SectorClassifier.classifyBesst('Communications', 'Telecomunicações')).toBe('telecom');
    expect(SectorClassifier.classifyBesst('Telecomunicacoes', '')).toBe('telecom');
  });

  it('should return null for non-BESST sectors such as retail or mining', () => {
    expect(SectorClassifier.classifyBesst('Retail Trade', 'Varejo')).toBeNull();
    expect(SectorClassifier.classifyBesst('Non-Energy Minerals', 'Mineração')).toBeNull();
    expect(SectorClassifier.classifyBesst('', '')).toBeNull();
  });

  it('should not misclassify oil and gas distribution as BESST energy or banks', () => {
    expect(
      SectorClassifier.classifyBesst('Utilities', 'Exploração, Refino e Distribuição'),
    ).toBeNull();
  });

  it('should normalize display sector names consistently', () => {
    expect(SectorClassifier.normalizeSectorLabel('Utilities', 'Água e Saneamento')).toBe(
      'Água e Saneamento',
    );
    expect(SectorClassifier.normalizeSectorLabel('Finance', '')).toBe('Finance');
    expect(SectorClassifier.normalizeSectorLabel('', '')).toBe('Não classificado');
  });
});
