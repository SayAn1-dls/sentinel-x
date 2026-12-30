"""
Unit Tests for Sentinel-X Input Validation Module
===================================================
Tests for email, IP, sensor payload, and alert config validators.
"""

import pytest
from src.utils.validator import (
    validate_email,
    validate_ip_address,
    sanitize_string,
    validate_sensor_payload,
    validate_alert_config,
    ValidationError,
)


class TestEmailValidation:
    """Test suite for email address validation."""

    def test_valid_email(self):
        assert validate_email("user@example.com") is True

    def test_valid_email_with_subdomain(self):
        assert validate_email("admin@mail.sentinel-x.io") is True

    def test_valid_email_with_plus(self):
        assert validate_email("user+tag@example.com") is True

    def test_invalid_email_no_at(self):
        with pytest.raises(ValidationError) as exc_info:
            validate_email("invalid-email")
        assert exc_info.value.field == "email"

    def test_invalid_email_no_domain(self):
        with pytest.raises(ValidationError):
            validate_email("user@")

    def test_invalid_email_no_tld(self):
        with pytest.raises(ValidationError):
            validate_email("user@localhost")

    def test_empty_email(self):
        with pytest.raises(ValidationError):
            validate_email("")


class TestIPValidation:
    """Test suite for IPv4 address validation."""

    def test_valid_ip(self):
        assert validate_ip_address("192.168.1.1") is True

    def test_valid_ip_zeros(self):
        assert validate_ip_address("0.0.0.0") is True

    def test_valid_ip_max(self):
        assert validate_ip_address("255.255.255.255") is True

    def test_invalid_ip_too_few_octets(self):
        with pytest.raises(ValidationError):
            validate_ip_address("192.168.1")

    def test_invalid_ip_too_many_octets(self):
        with pytest.raises(ValidationError):
            validate_ip_address("192.168.1.1.1")

    def test_invalid_ip_octet_out_of_range(self):
        with pytest.raises(ValidationError):
            validate_ip_address("192.168.1.256")

    def test_invalid_ip_negative_octet(self):
        with pytest.raises(ValidationError):
            validate_ip_address("192.168.-1.1")

    def test_invalid_ip_non_numeric(self):
        with pytest.raises(ValidationError):
            validate_ip_address("192.168.abc.1")

    def test_rejects_octet_with_an_underscore(self):
        # int("1_0") is 10, so this used to pass as 192.168.10.1.
        with pytest.raises(ValidationError):
            validate_ip_address("192.168.1_0.1")

    def test_rejects_octet_with_surrounding_space(self):
        # int(" 1") is 1, so this used to pass as 192.168.1.1.
        with pytest.raises(ValidationError):
            validate_ip_address("192.168. 1.1")

    def test_rejects_octet_with_a_sign(self):
        with pytest.raises(ValidationError):
            validate_ip_address("192.168.+1.1")

    def test_rejects_octet_with_leading_zeros(self):
        # 010 is 10 to Python but octal to some resolvers, so the string does
        # not name one address.
        with pytest.raises(ValidationError):
            validate_ip_address("192.168.010.1")

    def test_accepts_a_single_zero_octet(self):
        assert validate_ip_address("192.168.0.1") is True


class TestSanitizeString:
    """Test suite for string sanitization."""

    def test_normal_string_unchanged(self):
        assert sanitize_string("Hello, World!") == "Hello, World!"

    def test_strips_whitespace(self):
        assert sanitize_string("  hello  ") == "hello"

    def test_removes_null_bytes(self):
        assert sanitize_string("hello\x00world") == "helloworld"

    def test_removes_control_characters(self):
        result = sanitize_string("hello\x01\x02world")
        assert "\x01" not in result
        assert "\x02" not in result

    def test_truncates_long_string(self):
        long_str = "a" * 2000
        result = sanitize_string(long_str, max_length=100)
        assert len(result) == 100

    def test_preserves_newlines_and_tabs(self):
        result = sanitize_string("line1\nline2\ttab")
        assert "\n" in result
        assert "\t" in result

    def test_removes_c1_control_characters(self):
        # The old pattern stopped at DEL, so the C1 block survived.
        result = sanitize_string("hello\x85\x9bworld")
        assert result == "helloworld"

    def test_removes_zero_width_characters(self):
        result = sanitize_string("pay\u200bpal")
        assert result == "paypal"

    def test_removes_bidi_overrides(self):
        # A right-to-left override makes the rest of the line read backwards.
        result = sanitize_string("invoice\u202e\u2066.pdf")
        assert result == "invoice.pdf"

    def test_removes_byte_order_mark(self):
        assert sanitize_string("\ufeffname") == "name"

    def test_keeps_ordinary_non_ascii_text(self):
        assert sanitize_string("café ₹ 42 — ok") == "café ₹ 42 — ok"


class TestSensorPayloadValidation:
    """Test suite for sensor payload validation."""

    def test_valid_payload(self):
        payload = {
            "sensor_id": "550e8400-e29b-41d4-a716-446655440000",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "temperature", "value": 25.0}],
        }
        assert validate_sensor_payload(payload) is True

    def test_missing_sensor_id(self):
        payload = {
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "temperature", "value": 25.0}],
        }
        with pytest.raises(ValidationError):
            validate_sensor_payload(payload)

    def test_invalid_uuid_format(self):
        payload = {
            "sensor_id": "not-a-uuid",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "temperature", "value": 25.0}],
        }
        with pytest.raises(ValidationError):
            validate_sensor_payload(payload)

    def test_reading_without_value(self):
        payload = {
            "sensor_id": "550e8400-e29b-41d4-a716-446655440000",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "temperature"}],
        }
        with pytest.raises(ValidationError):
            validate_sensor_payload(payload)

    def test_non_numeric_reading_value(self):
        payload = {
            "sensor_id": "550e8400-e29b-41d4-a716-446655440000",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "temperature", "value": "hot"}],
        }
        with pytest.raises(ValidationError):
            validate_sensor_payload(payload)

    def test_boolean_reading_value_is_not_numeric(self):
        # True is an int subclass, so it used to pass as the reading value 1.
        payload = {
            "sensor_id": "550e8400-e29b-41d4-a716-446655440000",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "motion", "value": True}],
        }
        with pytest.raises(ValidationError):
            validate_sensor_payload(payload)

    def test_nan_reading_value_rejected(self):
        payload = {
            "sensor_id": "550e8400-e29b-41d4-a716-446655440000",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "temperature", "value": float("nan")}],
        }
        with pytest.raises(ValidationError):
            validate_sensor_payload(payload)

    def test_infinite_reading_value_rejected(self):
        payload = {
            "sensor_id": "550e8400-e29b-41d4-a716-446655440000",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "pressure", "value": float("inf")}],
        }
        with pytest.raises(ValidationError):
            validate_sensor_payload(payload)

    def test_zero_and_negative_reading_values_still_valid(self):
        payload = {
            "sensor_id": "550e8400-e29b-41d4-a716-446655440000",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": [{"type": "temperature", "value": -12}, {"type": "humidity", "value": 0}],
        }
        assert validate_sensor_payload(payload) is True


class TestAlertConfigValidation:
    """Test suite for alert configuration validation."""

    def test_valid_config(self):
        config = {
            "severity": "high",
            "channels": ["email", "webhook"],
            "threshold": 10.0,
        }
        assert validate_alert_config(config) is True

    def test_invalid_severity(self):
        with pytest.raises(ValidationError):
            validate_alert_config({"severity": "extreme"})

    def test_invalid_channel(self):
        with pytest.raises(ValidationError):
            validate_alert_config({"channels": ["carrier_pigeon"]})

    def test_negative_threshold(self):
        with pytest.raises(ValidationError):
            validate_alert_config({"threshold": -5.0})

class TestSensorPayloadReadingsType:
    def test_readings_not_a_list(self):
        payload = {
            "sensor_id": "550e8400-e29b-41d4-a716-446655440000",
            "timestamp": "2026-08-28T10:30:00Z",
            "readings": "not-a-list",
        }
        with pytest.raises(ValidationError) as exc_info:
            validate_sensor_payload(payload)
        assert exc_info.value.field == "readings"
