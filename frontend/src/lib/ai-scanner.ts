import { Transaction, ForensicScan, ScanFinding, ThreatLevel } from './types';
import { generateId, getRiskLevel } from './utils';

type PatternType = 'SMURFING' | 'LAYERING' | 'INTEGRATION' | 'PLACEMENT' | 'ROUND_TRIPPING';

interface PatternMatch {
  type: PatternType;
  confidence: number;
  transactions: string[];
  severity: ThreatLevel;
}

export class AIScanner {
  private modelVersion = 'SX-FORENSIC-AI-V4.0';

  async scan(target: string, transactions: Transaction[]): Promise<ForensicScan> {
    await this.simulateProcessing(1200);
    const patterns = this.detectPatterns(transactions);
    const findings = this.buildFindings(patterns);
    const maxLevel = this.getMaxSeverity(findings);
    return {
      id: generateId(),
      timestamp: Date.now(),
      target,
      status: 'COMPLETE',
      threatLevel: maxLevel,
      findings,
      confidence: this.computeConfidence(patterns),
    };
  }

  private detectPatterns(transactions: Transaction[]): PatternMatch[] {
    const patterns: PatternMatch[] = [];
    patterns.push(...this.detectSmurfing(transactions));
    patterns.push(...this.detectRoundTripping(transactions));
    return patterns;
  }

  private detectSmurfing(transactions: Transaction[]): PatternMatch[] {
    // Structuring is one actor splitting its own transfers to stay under the
    // reporting threshold, so the band only counts per sender. Counting across
    // the whole scope reports unrelated small transfers as a single pattern.
    const bySender = new Map<string, Transaction[]>();
    for (const t of transactions) {
      if (t.amount < 10000 && t.amount > 8000) {
        const group = bySender.get(t.sender);
        if (group) group.push(t);
        else bySender.set(t.sender, [t]);
      }
    }

    const patterns: PatternMatch[] = [];
    for (const group of bySender.values()) {
      if (group.length < 3) continue;
      patterns.push({
        type: 'SMURFING',
        confidence: Math.min(60 + group.length * 5, 95),
        transactions: group.map(t => t.id),
        severity: group.length > 5 ? 'HIGH' : 'MEDIUM',
      });
    }
    return patterns;
  }

  private detectRoundTripping(transactions: Transaction[]): PatternMatch[] {
    // Round-tripping means funds return to their origin, so a transfer only
    // counts when the reverse transfer also exists. An entity that both sends
    // and receives is ordinary business, not a cycle, and a self-transfer is a
    // different anomaly entirely.
    const transfers = new Set(transactions.map(t => `${t.sender}->${t.receiver}`));
    const cycling = transactions.filter(
      t => t.sender !== t.receiver && transfers.has(`${t.receiver}->${t.sender}`)
    );
    if (cycling.length === 0) return [];
    return [{
      type: 'ROUND_TRIPPING',
      confidence: 78,
      transactions: cycling.map(t => t.id),
      severity: 'HIGH',
    }];
  }

  private buildFindings(patterns: PatternMatch[]): ScanFinding[] {
    return patterns.map(p => ({
      id: generateId(),
      type: p.type,
      description: this.describePattern(p.type),
      severity: p.severity,
      evidence: p.transactions,
    }));
  }

  private describePattern(type: PatternType): string {
    const descriptions: Record<PatternType, string> = {
      SMURFING: 'Multiple transactions structured below reporting threshold',
      LAYERING: 'Complex multi-layer transaction chain to obscure origin',
      INTEGRATION: 'Illicit funds being integrated into legitimate assets',
      PLACEMENT: 'Initial placement of illicit funds detected',
      ROUND_TRIPPING: 'Funds cycling through same entities detected',
    };
    return descriptions[type];
  }

  private getMaxSeverity(findings: ScanFinding[]): ThreatLevel {
    const order: ThreatLevel[] = ['CLEAR', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
    return findings.reduce((max, f) => order.indexOf(f.severity) > order.indexOf(max) ? f.severity : max, 'CLEAR' as ThreatLevel);
  }

  private computeConfidence(patterns: PatternMatch[]): number {
    if (!patterns.length) return 10;
    return Math.round(patterns.reduce((sum, p) => sum + p.confidence, 0) / patterns.length);
  }

  private simulateProcessing(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  get version(): string { return this.modelVersion; }
}

export const aiScanner = new AIScanner();
