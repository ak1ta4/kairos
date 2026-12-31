#!/usr/bin/env bash
# Homelab. Stream the three credentials into restic without a plaintext archive.
set -euo pipefail
umask 077
repository=(sudo restic -p /etc/homelab/copias/clave -r /srv/datos/copias/restic)
sudo systemd-run --pipe --quiet --wait --collect \
  -p LoadCredentialEncrypted=kairos-env \
  -p LoadCredentialEncrypted=kairos-ssh \
  -p LoadCredentialEncrypted=kairos-db-key \
  /bin/sh -ec 'cd "$CREDENTIALS_DIRECTORY"; exec tar cf - kairos-db-key kairos-env kairos-ssh' |
  "${repository[@]}" backup --stdin --stdin-filename kairos-recovery.tar --tag kairos-recovery

# Both streams go straight to cmp. Print no secret, including on failure.
for name in kairos-db-key kairos-env kairos-ssh; do
  "${repository[@]}" dump --tag kairos-recovery latest /kairos-recovery.tar |
    tar -xOf - "$name" |
    cmp - <(sudo systemd-creds decrypt "/etc/credstore.encrypted/$name" -)
done
echo 'Recuperación verificada con restic.'
