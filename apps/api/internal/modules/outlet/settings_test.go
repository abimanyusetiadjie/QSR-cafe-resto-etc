package outlet

import "testing"

func TestSettingsConfigValidation(t *testing.T) {
	valid := DefaultQSRConfig()
	if err := valid.Validate(); err != nil {
		t.Fatalf("DefaultQSRConfig should be valid, got %v", err)
	}

	badMode := DefaultQSRConfig()
	badMode.OperationMode = "UNKNOWN_MODE"
	if err := badMode.Validate(); err == nil {
		t.Fatalf("expected error for invalid operation_mode")
	}

	badRounding := DefaultQSRConfig()
	badRounding.RoundingUnit = 250
	if err := badRounding.Validate(); err == nil {
		t.Fatalf("expected error for unsupported rounding_unit")
	}

	badBPS := DefaultQSRConfig()
	badBPS.TaxPB1BPS = 15000
	if err := badBPS.Validate(); err == nil {
		t.Fatalf("expected error for tax_pb1_bps > 10000")
	}

	badKDS := DefaultQSRConfig()
	badKDS.KDSThresholds.WarningMinutes = 25
	badKDS.KDSThresholds.CriticalMinutes = 20
	if err := badKDS.Validate(); err == nil {
		t.Fatalf("expected error when critical_minutes <= warning_minutes")
	}
}
