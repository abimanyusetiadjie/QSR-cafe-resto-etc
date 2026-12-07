package config

import (
	"encoding/hex"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

// Config holds application-wide environment configuration for API and Worker.
type Config struct {
	AppEnv              string
	APIPort             string
	DatabaseURL         string
	RedisAddr           string
	RedisPassword       string
	JWTAccessSecret     string
	JWTRefreshSecret    string
	JWTAccessTTL        time.Duration
	JWTRefreshTTL       time.Duration
	EncryptionMasterKey []byte
	CORSAllowedOrigins  []string
	UploadDir           string
}

// Load reads environment variables (optionally loading .env files in dev).
func Load() (*Config, error) {
	// Load .env from current directory or monorepo root if present.
	for _, candidate := range []string{".env", "../../.env"} {
		if _, statErr := os.Stat(candidate); statErr == nil {
			if err := godotenv.Load(candidate); err != nil {
				return nil, fmt.Errorf("config.Load: read %s: %w", candidate, err)
			}
			break
		}
	}

	appEnv := getEnv("APP_ENV", "development")
	apiPort := getEnv("API_PORT", "8080")
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		return nil, fmt.Errorf("config.Load: DATABASE_URL is required")
	}

	redisAddr := getEnv("REDIS_ADDR", "localhost:6379")
	redisPassword := os.Getenv("REDIS_PASSWORD")

	jwtAccessSecret := os.Getenv("JWT_ACCESS_SECRET")
	if len(jwtAccessSecret) < 32 {
		return nil, fmt.Errorf("config.Load: JWT_ACCESS_SECRET must be at least 32 characters")
	}

	jwtRefreshSecret := os.Getenv("JWT_REFRESH_SECRET")
	if len(jwtRefreshSecret) < 32 {
		return nil, fmt.Errorf("config.Load: JWT_REFRESH_SECRET must be at least 32 characters")
	}

	accessMinutes, err := getEnvInt("JWT_ACCESS_TTL_MINUTES", 15)
	if err != nil {
		return nil, fmt.Errorf("config.Load: invalid JWT_ACCESS_TTL_MINUTES: %w", err)
	}
	refreshHours, err := getEnvInt("JWT_REFRESH_TTL_HOURS", 168)
	if err != nil {
		return nil, fmt.Errorf("config.Load: invalid JWT_REFRESH_TTL_HOURS: %w", err)
	}

	keyHex := strings.TrimSpace(os.Getenv("ENCRYPTION_MASTER_KEY_HEX"))
	masterKey, err := hex.DecodeString(keyHex)
	if err != nil || len(masterKey) != 32 {
		return nil, fmt.Errorf("config.Load: ENCRYPTION_MASTER_KEY_HEX must be exactly 64 hex characters (32 bytes)")
	}

	rawOrigins := getEnv("CORS_ALLOWED_ORIGINS", "http://localhost:3000")
	origins := make([]string, 0)
	for _, o := range strings.Split(rawOrigins, ",") {
		trimmed := strings.TrimSpace(o)
		if trimmed != "" {
			origins = append(origins, trimmed)
		}
	}

	uploadDir := getEnv("UPLOAD_DIR", "./uploads")

	return &Config{
		AppEnv:              appEnv,
		APIPort:             apiPort,
		DatabaseURL:         dbURL,
		RedisAddr:           redisAddr,
		RedisPassword:       redisPassword,
		JWTAccessSecret:     jwtAccessSecret,
		JWTRefreshSecret:    jwtRefreshSecret,
		JWTAccessTTL:        time.Duration(accessMinutes) * time.Minute,
		JWTRefreshTTL:       time.Duration(refreshHours) * time.Hour,
		EncryptionMasterKey: masterKey,
		CORSAllowedOrigins:  origins,
		UploadDir:           uploadDir,
	}, nil
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) (int, error) {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, fmt.Errorf("parse %s: %w", key, err)
	}
	return n, nil
}
