import { NetworkSecurityMonitor } from '@/lib/network-security';
import { MOCK_GATEWAYS } from '@/lib/mock-data';

describe('NetworkSecurityMonitor', () => {
  let monitor: NetworkSecurityMonitor;

  beforeEach(() => {
    monitor = new NetworkSecurityMonitor();
  });

  it('returns all gateways', () => {
    const gateways = monitor.getAll();
    expect(gateways.length).toBeGreaterThan(0);
  });

  it('returns only online gateways', () => {
    const online = monitor.getOnline();
    expect(online.every(g => g.status === 'ONLINE')).toBe(true);
  });

  it('computes health score as percentage', () => {
    const score = monitor.getHealthScore();
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(100);
  });

  it('returns encryption status for valid gateway', () => {
    const gateways = monitor.getAll();
    const { secure, protocol, bits } = monitor.checkEncryption(gateways[0].id);
    expect(typeof secure).toBe('boolean');
    expect(typeof protocol).toBe('string');
    expect(typeof bits).toBe('number');
  });

  it('returns insecure status for unknown gateway', () => {
    const { secure, protocol } = monitor.checkEncryption('UNKNOWN-GW');
    expect(secure).toBe(false);
    expect(protocol).toBe('PLAIN');
  });

  it('adds a new gateway', () => {
    const before = monitor.getAll().length;
    monitor.addGateway('TEST-GW', 'TLS_1_3', 256);
    expect(monitor.getAll().length).toBe(before + 1);
  });

  it('simulates heartbeat without errors', () => {
    expect(() => monitor.simulateHeartbeat()).not.toThrow();
  });

  it('does not leak added gateways into other instances or the mock data', () => {
    const other = new NetworkSecurityMonitor();
    const before = other.getAll().length;
    const mockBefore = MOCK_GATEWAYS.length;
    monitor.addGateway('LEAK-TEST-GW', 'TLS_1_3', 256);
    expect(other.getAll().length).toBe(before);
    expect(MOCK_GATEWAYS.length).toBe(mockBefore);
  });

  it('stays isolated from other instances after a heartbeat', () => {
    const other = new NetworkSecurityMonitor();
    monitor.simulateHeartbeat();
    const before = other.getAll().length;
    monitor.addGateway('POST-HEARTBEAT-GW', 'TLS_1_3', 256);
    expect(other.getAll().length).toBe(before);
  });
});

describe('NetworkSecurityMonitor heartbeat latency', () => {
  function monitorWithLatency(latency: number) {
    const monitor = new NetworkSecurityMonitor();
    const gw = monitor.addGateway('HEARTBEAT-GW', 'TLS_1_3', 256);
    gw.latency = latency;
    return { monitor, id: gw.id };
  }

  function latencyOf(monitor: NetworkSecurityMonitor, id: string) {
    return monitor.getAll().find(g => g.id === id)!.latency;
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('never walks latency below the floor over repeated heartbeats', () => {
    const { monitor, id } = monitorWithLatency(7);
    jest.spyOn(Math, 'random').mockReturnValue(0); // strongest downward jitter
    for (let i = 0; i < 10; i++) monitor.simulateHeartbeat();
    expect(latencyOf(monitor, id)).toBeGreaterThanOrEqual(5);
  });

  it('never walks latency above the ceiling over repeated heartbeats', () => {
    const { monitor, id } = monitorWithLatency(248);
    jest.spyOn(Math, 'random').mockReturnValue(0.999); // strongest upward jitter
    for (let i = 0; i < 10; i++) monitor.simulateHeartbeat();
    expect(latencyOf(monitor, id)).toBeLessThanOrEqual(250);
  });

  it('keeps latency unchanged when the jitter is neutral', () => {
    const { monitor, id } = monitorWithLatency(42);
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    monitor.simulateHeartbeat();
    expect(latencyOf(monitor, id)).toBe(42);
  });

  it('stamps lastChecked on every heartbeat', () => {
    const { monitor, id } = monitorWithLatency(42);
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const before = Date.now();
    monitor.simulateHeartbeat();
    const after = monitor.getAll().find(g => g.id === id)!;
    expect(after.lastChecked).toBeGreaterThanOrEqual(before);
  });
});
