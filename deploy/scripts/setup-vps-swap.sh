#!/usr/bin/env bash
set -euo pipefail

# Idempotent 2 GB Linux Swap Setup for Low-RAM VPS (2 GB RAM / ~1 GB free)
# Prevents OOM-kill during Go Docker builds or sudden weekend traffic spikes.
# Run as root: sudo bash deploy/scripts/setup-vps-swap.sh

SWAPFILE="/swapfile"
SWAP_SIZE_MB=2048

if swapon --show | grep -q "${SWAPFILE}"; then
  echo "[OK] Swap ${SWAPFILE} sudah aktif:"
  swapon --show
  exit 0
fi

echo "[INFO] Membuat swapfile ${SWAP_SIZE_MB}MB di ${SWAPFILE}..."
if command -v fallocate >/dev/null 2>&1; then
  fallocate -l "${SWAP_SIZE_MB}M" "${SWAPFILE}"
else
  dd if=/dev/zero of="${SWAPFILE}" bs=1M count="${SWAP_SIZE_MB}" status=progress
fi

chmod 600 "${SWAPFILE}"
mkswap "${SWAPFILE}"
swapon "${SWAPFILE}"

if ! grep -q "^${SWAPFILE} " /etc/fstab; then
  echo "${SWAPFILE} none swap sw 0 0" >> /etc/fstab
fi

# Tune swappiness low (10) so active Go/PG memory stays in RAM and swap is only a safety net.
sysctl -w vm.swappiness=10
if ! grep -q "^vm.swappiness=" /etc/sysctl.conf; then
  echo "vm.swappiness=10" >> /etc/sysctl.conf
fi

echo "[DONE] Swap 2 GB aktif:"
free -h
