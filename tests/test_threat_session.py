"""Unit tests for the untested ThreatGraph and SessionRiskTracker modules."""

import math
import time

import pytest

from src.modules.session_risk import (
    EventType,
    SessionEvent,
    SessionRiskTracker,
    _auth_failure_score,
    _export_score,
    _geo_jump_score,
    _idle_resume_score,
    _privilege_score,
    _ua_switch_score,
    _velocity_score,
)
from src.modules.threat_graph import (
    EDGE_WEIGHT,
    EdgeKind,
    NodeKind,
    ThreatGraph,
)


def _lateral_graph():
    """A -> B -> C -> D lateral-movement chain (weight 0.7 per hop)."""
    g = ThreatGraph()
    for nid in ("A", "B", "C", "D"):
        g.add_node(nid, NodeKind.DEVICE)
    for src, dst in (("A", "B"), ("B", "C"), ("C", "D")):
        g.add_edge(src, dst, EdgeKind.LATERAL_MOVE)
    return g


class TestThreatGraph:
    def test_edge_weight_comes_from_kind(self):
        g = ThreatGraph()
        g.add_node("a", NodeKind.IP)
        g.add_node("b", NodeKind.USER)
        e = g.add_edge("a", "b", EdgeKind.LOGIN)
        assert e.weight == EDGE_WEIGHT[EdgeKind.LOGIN] == 0.2

    def test_high_weight_edge_propagates_risk(self):
        g = ThreatGraph()
        g.add_node("victim", NodeKind.DEVICE)
        g.add_edge("attacker", "victim", EdgeKind.EXPLOIT)  # weight 1.0
        assert g._nodes["victim"].risk_score == 0.2  # +weight * 0.2

    def test_low_weight_edge_does_not_propagate_risk(self):
        g = ThreatGraph()
        g.add_node("victim", NodeKind.DEVICE)
        g.add_edge("attacker", "victim", EdgeKind.DNS_QUERY)  # weight 0.1
        assert g._nodes["victim"].risk_score == 0.0

    def test_risk_propagation_capped_at_one(self):
        g = ThreatGraph()
        g.add_node("victim", NodeKind.DEVICE)
        for i in range(10):
            g.add_edge(f"src{i}", "victim", EdgeKind.EXPLOIT)
        assert g._nodes["victim"].risk_score == 1.0

    def test_add_node_is_idempotent(self):
        g = ThreatGraph()
        g.add_node("a", NodeKind.IP, risk_score=0.5)
        g.add_node("a", NodeKind.IP, risk_score=0.9)  # should not reset
        assert g._nodes["a"].risk_score == 0.5
        assert g.stats()["nodes"] == 1

    def test_attack_chains_sorted_by_weight(self):
        g = _lateral_graph()
        chains = g.attack_chains("A")
        totals = [c.total_weight for c in chains]
        assert totals == sorted(totals, reverse=True)
        # Longest chain A->B->C->D: 3 hops x 0.7
        assert chains[0].nodes == ["A", "B", "C", "D"]
        assert chains[0].total_weight == 2.1
        assert chains[0].severity == "MEDIUM"  # >= 1.5

    def test_attack_chains_respect_min_weight(self):
        g = ThreatGraph()
        g.add_edge("a", "b", EdgeKind.LOGIN)       # 0.2 - below default min 0.5
        g.add_edge("a", "c", EdgeKind.LATERAL_MOVE)  # 0.7
        chains = g.attack_chains("a")
        assert all("b" not in c.nodes for c in chains)
        assert any(c.nodes == ["a", "c"] for c in chains)

    def test_attack_chain_severity_bands(self):
        g = ThreatGraph()
        g.add_edge("a", "b", EdgeKind.EXPLOIT)   # 1.0
        g.add_edge("b", "c", EdgeKind.EXPLOIT)   # 1.0
        g.add_edge("c", "d", EdgeKind.EXFIL)     # 0.95
        g.add_edge("d", "e", EdgeKind.EXFIL)     # 0.95 -> total 3.9
        chains = g.attack_chains("a")
        assert chains[0].total_weight == 3.9
        assert chains[0].severity == "HIGH"  # >= 2.5, < 4.0

    def test_blast_radius_excludes_origin_and_respects_depth(self):
        g = ThreatGraph()
        prev = "n0"
        for i in range(1, 8):
            g.add_edge(prev, f"n{i}", EdgeKind.LATERAL_MOVE)
            prev = f"n{i}"
        assert g.blast_radius("n0", max_depth=2) == {"n1", "n2"}
        assert "n0" not in g.blast_radius("n0", max_depth=10)

    def test_impact_score_sums_risk_in_radius(self):
        g = ThreatGraph()
        # add_edge does not auto-register nodes; ingest_event is the one-shot API.
        g.ingest_event("a", NodeKind.IP, "b", NodeKind.DEVICE, EdgeKind.EXPLOIT)
        g.ingest_event("b", NodeKind.DEVICE, "c", NodeKind.DEVICE, EdgeKind.EXPLOIT)
        assert g.impact_score("a") == 0.4  # b.risk 0.2 + c.risk 0.2

    def test_pivot_nodes_on_linear_chain(self):
        g = _lateral_graph()
        pivots = g.pivot_nodes()
        # B and C sit on paths; A and D are endpoints.
        assert {p.node_id for p in pivots} == {"B", "C"}
        for p in pivots:
            assert p.betweenness == 1.0  # normalized by max
            # 0.4*1.0 + 0.3*(1/10) + 0.3*(1/10)
            assert p.pivot_score == 0.46

    def test_subgraph_depth_limited(self):
        g = _lateral_graph()
        sub = g.subgraph("A", depth=1)
        assert set(sub._nodes) == {"A", "B"}
        assert sub.stats()["edges"] == 1

    def test_suspicious_clusters_by_avg_risk(self):
        g = ThreatGraph()
        # High-risk component
        g.add_node("h1", NodeKind.IP, risk_score=0.9)
        g.add_node("h2", NodeKind.IP, risk_score=0.7)
        g.add_edge("h1", "h2", EdgeKind.C2_BEACON)
        # Low-risk component
        g.add_node("l1", NodeKind.IP, risk_score=0.1)
        g.add_node("l2", NodeKind.IP, risk_score=0.0)
        g.add_edge("l1", "l2", EdgeKind.DNS_QUERY)
        clusters = g.suspicious_clusters(min_risk=0.5)
        assert clusters == [{"h1", "h2"}]

    def test_stats_and_top_risk(self):
        g = _lateral_graph()
        s = g.stats()
        assert s["nodes"] == 4 and s["edges"] == 3
        assert s["edge_types"]["lateral_move"] == 3
        assert len(g.top_risk_nodes(2)) == 2


class TestSessionRiskFactors:
    def test_velocity_score_bounds(self):
        assert _velocity_score(0) == 0.0
        assert _velocity_score(-5) == 0.0
        # rpm = 10x baseline saturates the log curve at 1.0
        assert _velocity_score(300.0, baseline_rpm=30.0) == 1.0

    def test_auth_failure_score_exponential(self):
        assert _auth_failure_score(0) == 0.0
        assert _auth_failure_score(5) == pytest.approx(1.0 - math.exp(-1.0))
        assert _auth_failure_score(20) > 0.98

    def test_simple_factor_caps(self):
        assert _geo_jump_score(3) == 1.0       # 0.4 * 3 capped
        assert _ua_switch_score(1) == 0.35
        assert _privilege_score(2) == 1.0      # 0.5 * 2 capped
        assert _export_score(1) == 0.45

    def test_idle_resume_threshold(self):
        assert _idle_resume_score(1799) == 0.0
        assert _idle_resume_score(1800) == 0.0
        assert _idle_resume_score(5400) == 0.5  # fully capped


class TestSessionRiskTracker:
    def test_first_event_sets_fingerprint(self):
        t = SessionRiskTracker()
        t.update("s1", SessionEvent(EventType.REQUEST, ip="1.2.3.4",
                                    country="IN", user_agent="Chrome", ts=1000.0))
        st = t._sessions["s1"]
        assert (st.origin_ip, st.origin_country, st.origin_ua) == ("1.2.3.4", "IN", "Chrome")

    def test_failed_auth_counting(self):
        t = SessionRiskTracker()
        for code, expected in ((401, 1), (403, 2), (200, 2)):
            t.update("s1", SessionEvent(EventType.AUTH_ATTEMPT, status_code=code, ts=1000.0))
            assert t._sessions["s1"].failed_auth_count == expected

    def test_geo_jump_only_on_country_change(self):
        t = SessionRiskTracker()
        t.update("s1", SessionEvent(EventType.REQUEST, country="IN", ts=1000.0))
        t.update("s1", SessionEvent(EventType.GEO_CHANGE, country="IN", ts=1001.0))
        assert t._sessions["s1"].geo_jumps == 0
        t.update("s1", SessionEvent(EventType.GEO_CHANGE, country="RU", ts=1002.0))
        assert t._sessions["s1"].geo_jumps == 1

    def test_ua_switch_only_on_change(self):
        t = SessionRiskTracker()
        t.update("s1", SessionEvent(EventType.REQUEST, user_agent="Chrome", ts=1000.0))
        t.update("s1", SessionEvent(EventType.UA_CHANGE, user_agent="Chrome", ts=1001.0))
        assert t._sessions["s1"].ua_switches == 0
        t.update("s1", SessionEvent(EventType.UA_CHANGE, user_agent="curl/8", ts=1002.0))
        assert t._sessions["s1"].ua_switches == 1

    def test_score_rises_with_failed_auths(self):
        t = SessionRiskTracker()
        scores = []
        for _ in range(5):
            scores.append(t.update("s1", SessionEvent(EventType.AUTH_ATTEMPT,
                                                      status_code=401, ts=1000.0)))
        assert scores == sorted(scores)
        assert scores[-1] > 0

    def test_ewma_converges_to_persistent_raw(self):
        t = SessionRiskTracker()
        for _ in range(5):
            t.update("s1", SessionEvent(EventType.AUTH_ATTEMPT, status_code=401, ts=1000.0))
        # Failure counters are cumulative and never reset, so benign events do
        # not decay the score: raw stays at the auth factor and EWMA converges
        # up to it. (Old timestamps keep the velocity factor at 0.)
        for _ in range(60):
            t.update("s1", SessionEvent(EventType.REQUEST, ts=1000.0))
        expected_raw = 0.25 * (1.0 - math.exp(-0.2 * 5))
        assert t.score("s1") == pytest.approx(expected_raw, abs=0.001)

    def test_velocity_factor_with_live_timestamps(self):
        t = SessionRiskTracker()
        score = 0.0
        for _ in range(60):
            score = t.update("s1", SessionEvent(EventType.REQUEST, ts=time.time()))
        # rpm=60, baseline 30 -> velocity factor log1p(2)/log1p(10), weight 0.25
        expected_raw = 0.25 * (math.log1p(2) / math.log1p(10))
        assert abs(score - expected_raw) < 0.005

    def test_velocity_counts_a_burst_instead_of_capping_it(self):
        # A fixed buffer of stored timestamps could never report more than its
        # own size, so a 600-request burst used to look like 60 rpm.
        t = SessionRiskTracker()
        now = time.time()
        score = 0.0
        for _ in range(600):
            score = t.update("s1", SessionEvent(EventType.REQUEST, ts=now))
        assert t._sessions["s1"].requests_per_minute() >= 590
        # 600 rpm against a 30 rpm baseline saturates the velocity factor at
        # 1.0, which alone carries the full 0.25 weight.
        assert score > 0.2

    def test_velocity_storage_stays_bounded(self):
        t = SessionRiskTracker()
        start = 1000.0
        for i in range(10_000):
            t.update("s1", SessionEvent(EventType.REQUEST, ts=start + i * 0.5))
        state = t._sessions["s1"]
        assert len(state._req_buckets) <= state._MAX_BUCKET_AGE_S + 2

    def test_requests_outside_the_window_do_not_count(self):
        t = SessionRiskTracker()
        old = time.time() - 300
        for _ in range(200):
            t.update("s1", SessionEvent(EventType.REQUEST, ts=old))
        assert t._sessions["s1"].requests_per_minute() == 0

    def test_unknown_session_score_is_none(self):
        t = SessionRiskTracker()
        assert t.score("nope") is None

    def test_evict_stale_removes_old_sessions(self):
        t = SessionRiskTracker(session_ttl_s=3600)
        t.update("old", SessionEvent(EventType.REQUEST, ts=1000.0))
        t.update("new", SessionEvent(EventType.REQUEST, ts=time.time()))
        assert t.evict_stale() == 1
        assert t.score("old") is None
        assert t.score("new") is not None

    def test_top_risky_ordering(self):
        t = SessionRiskTracker()
        for _ in range(3):
            t.update("risky", SessionEvent(EventType.AUTH_ATTEMPT, status_code=401, ts=1000.0))
        t.update("calm", SessionEvent(EventType.REQUEST, ts=1000.0))
        ranked = t.top_risky()
        assert ranked[0][0] == "risky"
        assert t.session_count() == 2


class TestOutOfOrderEvents:
    def test_delayed_event_does_not_regress_last_seen(self):
        # Regression: `state.last_seen = event.ts` let an out-of-order
        # (delayed/queued) event with an older ts move last_seen backwards,
        # making an active session look idle and evictable.
        t = SessionRiskTracker(session_ttl_s=60.0)
        now = time.time()
        t.update("s1", SessionEvent(EventType.REQUEST, ts=now))
        t.update("s1", SessionEvent(EventType.REQUEST, ts=now - 3600.0))
        assert t._sessions["s1"].last_seen == now

    def test_active_session_survives_eviction_after_delayed_event(self):
        t = SessionRiskTracker(session_ttl_s=60.0)
        now = time.time()
        t.update("s1", SessionEvent(EventType.REQUEST, ts=now))
        t.update("s1", SessionEvent(EventType.REQUEST, ts=now - 3600.0))
        assert t.evict_stale() == 0
        assert t.session_count() == 1

    def test_last_seen_still_advances_on_newer_events(self):
        t = SessionRiskTracker()
        t.update("s1", SessionEvent(EventType.REQUEST, ts=1000.0))
        t.update("s1", SessionEvent(EventType.REQUEST, ts=2000.0))
        assert t._sessions["s1"].last_seen == 2000.0


class TestTrackerQueries:
    def test_score_returns_none_for_unknown_session(self):
        t = SessionRiskTracker()
        assert t.score("nope") is None

    def test_score_returns_current_ewma(self):
        t = SessionRiskTracker()
        returned = t.update("s1", SessionEvent(EventType.AUTH_ATTEMPT,
                                               status_code=401, ts=1000.0))
        assert t.score("s1") == returned

    def test_evict_stale_removes_only_expired_sessions(self):
        t = SessionRiskTracker(session_ttl_s=60.0)
        now = time.time()
        t.update("old", SessionEvent(EventType.REQUEST, ts=now - 120.0))
        t.update("fresh", SessionEvent(EventType.REQUEST, ts=now))
        assert t.evict_stale() == 1
        assert t.score("old") is None
        assert t.score("fresh") is not None

    def test_top_risky_respects_n(self):
        t = SessionRiskTracker()
        for i in range(5):
            t.update(f"s{i}", SessionEvent(EventType.AUTH_ATTEMPT,
                                           status_code=401, ts=1000.0 + i))
        assert len(t.top_risky(3)) == 3

    def test_session_age_and_idle_gap(self):
        t = SessionRiskTracker()
        now = time.time()
        t.update("s1", SessionEvent(EventType.REQUEST, ts=now))
        state = t._sessions["s1"]
        assert 0.0 <= state.session_age_s() < 5.0
        assert 0.0 <= state.idle_gap_s() < 5.0

class TestPrivilegeAndExportSignals:
    """PRIVILEGE_CHANGE and DATA_EXPORT events must feed their counters and
    the privilege/export factors through the public update() API."""

    def test_privilege_change_event_counted(self):
        t = SessionRiskTracker()
        t.update("s1", SessionEvent(EventType.PRIVILEGE_CHANGE, ts=1000.0))
        assert t._sessions["s1"].privilege_changes == 1

    def test_data_export_event_counted(self):
        t = SessionRiskTracker()
        t.update("s1", SessionEvent(EventType.DATA_EXPORT, ts=1000.0))
        assert t._sessions["s1"].data_exports == 1

    def test_privilege_and_export_do_not_touch_other_counters(self):
        t = SessionRiskTracker()
        t.update("s1", SessionEvent(EventType.PRIVILEGE_CHANGE, ts=1000.0))
        t.update("s1", SessionEvent(EventType.DATA_EXPORT, ts=1000.0))
        st = t._sessions["s1"]
        assert st.failed_auth_count == 0
        assert st.geo_jumps == 0
        assert st.ua_switches == 0

    def test_first_privilege_change_matches_factor_weight(self):
        # Old ts keeps velocity at 0; only the privilege factor is live:
        # raw = 0.10 * 0.5 = 0.05, first EWMA pull = 0.3 * 0.05 = 0.015
        t = SessionRiskTracker()
        score = t.update("s1", SessionEvent(EventType.PRIVILEGE_CHANGE, ts=1000.0))
        assert score == pytest.approx(0.3 * 0.10 * 0.5, abs=1e-4)

    def test_first_data_export_matches_factor_weight(self):
        # raw = 0.07 * 0.45 = 0.0315, first EWMA pull = 0.3 * 0.0315
        t = SessionRiskTracker()
        score = t.update("s1", SessionEvent(EventType.DATA_EXPORT, ts=1000.0))
        assert score == pytest.approx(0.3 * 0.07 * 0.45, abs=1e-4)

    def test_privilege_factor_saturates_at_cap(self):
        # _privilege_score caps at 2 changes; a tracker fed 30 changes must
        # converge to the same raw score as one fed exactly 2 (0.10 * 1.0),
        # not keep climbing with the change count.
        def converged(changes):
            t = SessionRiskTracker()
            score = 0.0
            for _ in range(changes):
                score = t.update("s1", SessionEvent(EventType.PRIVILEGE_CHANGE,
                                                    ts=1000.0))
            return score
        assert converged(30) == pytest.approx(converged(40), abs=1e-4)
        assert converged(40) == pytest.approx(0.10, abs=0.001)

    def test_export_factor_saturates_at_cap(self):
        # _export_score caps at 0.45 * 3 > 1.0; converged raw stays 0.07.
        t = SessionRiskTracker()
        score = 0.0
        for _ in range(40):
            score = t.update("s1", SessionEvent(EventType.DATA_EXPORT, ts=1000.0))
        assert score == pytest.approx(0.07, abs=0.001)

    def test_all_three_signal_factors_stack(self):
        # 40 rounds of (PRIVILEGE_CHANGE, DATA_EXPORT, AUTH_ATTEMPT 401):
        # auth -> 1-exp(-8) ~= 0.99966, privilege -> 1.0, export -> 1.0
        # raw -> 0.25*0.99966 + 0.10 + 0.07 = 0.41992
        t = SessionRiskTracker()
        score = 0.0
        for i in range(40):
            ts = 1000.0 + i * 0.001  # all far in the past: velocity stays 0
            t.update("s1", SessionEvent(EventType.PRIVILEGE_CHANGE, ts=ts))
            t.update("s1", SessionEvent(EventType.DATA_EXPORT, ts=ts))
            score = t.update("s1", SessionEvent(EventType.AUTH_ATTEMPT,
                                                status_code=401, ts=ts))
        expected = 0.25 * (1.0 - math.exp(-0.2 * 40)) + 0.10 + 0.07
        assert score == pytest.approx(expected, abs=0.002)

class TestThreatGraphRevisitGuards:
    def test_pivot_nodes_diamond_not_double_counted(self):
        # Diamond A->B, A->C, B->D, C->D: BFS enqueues D twice; the
        # visited-guard must skip the second encounter.
        g = ThreatGraph()
        for nid in ("A", "B", "C", "D"):
            g.add_node(nid, NodeKind.DEVICE)
        g.add_edge("A", "B", EdgeKind.LATERAL_MOVE)
        g.add_edge("A", "C", EdgeKind.LATERAL_MOVE)
        g.add_edge("B", "D", EdgeKind.LATERAL_MOVE)
        g.add_edge("C", "D", EdgeKind.LATERAL_MOVE)
        pivots = g.pivot_nodes()
        assert {p.node_id for p in pivots} == {"B", "C"}
        assert all(p.betweenness == 1.0 for p in pivots)

    def test_suspicious_clusters_diamond_component_once(self):
        # Diamond connectivity: the component BFS re-encounters D; the
        # guard keeps every node in the cluster exactly once.
        g = ThreatGraph()
        for nid in ("A", "B", "C", "D"):
            g.add_node(nid, NodeKind.DEVICE, risk_score=0.9)
        g.add_edge("A", "B", EdgeKind.LATERAL_MOVE)
        g.add_edge("A", "C", EdgeKind.LATERAL_MOVE)
        g.add_edge("B", "D", EdgeKind.LATERAL_MOVE)
        g.add_edge("C", "D", EdgeKind.LATERAL_MOVE)
        assert g.suspicious_clusters(min_risk=0.5) == [{"A", "B", "C", "D"}]
