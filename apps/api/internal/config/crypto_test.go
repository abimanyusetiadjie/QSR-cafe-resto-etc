package config

import (
	"bytes"
	"testing"
)

func TestCryptoAES256GCM(t *testing.T) {
	key := bytes.Repeat([]byte{0x42}, 32)
	c, err := NewCrypto(key)
	if err != nil {
		t.Fatalf("NewCrypto failed: %v", err)
	}

	secret := "SB-Mid-server-SuperSecretKey-12345"
	enc1, err := c.Encrypt(secret)
	if err != nil {
		t.Fatalf("Encrypt 1 failed: %v", err)
	}
	enc2, err := c.Encrypt(secret)
	if err != nil {
		t.Fatalf("Encrypt 2 failed: %v", err)
	}
	if enc1 == enc2 {
		t.Fatalf("expected distinct ciphertexts due to random nonce, got identical values")
	}

	dec, err := c.Decrypt(enc1)
	if err != nil {
		t.Fatalf("Decrypt failed: %v", err)
	}
	if dec != secret {
		t.Fatalf("Decrypt = %q, want %q", dec, secret)
	}

	// Tampered ciphertext must fail GCM authentication.
	tampered := enc1[:len(enc1)-2] + "AA"
	if tampered == enc1 {
		tampered = enc1[:len(enc1)-2] + "BB"
	}
	if _, err := c.Decrypt(tampered); err == nil {
		t.Fatalf("expected error decrypting tampered ciphertext")
	}

	// Reject wrong master key length.
	if _, err := NewCrypto([]byte("too-short")); err == nil {
		t.Fatalf("expected error for invalid master key length")
	}
}
