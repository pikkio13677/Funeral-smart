#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

required=(DATABASE_URL AGE_RECIPIENT BACKUP_S3_BUCKET AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_DEFAULT_REGION)
for name in "${required[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    echo "Missing required backup configuration: $name" >&2
    exit 2
  fi
done

if [[ ! "$DATABASE_URL" =~ ^postgres(ql)?:// ]]; then
  echo "DATABASE_URL must be a PostgreSQL connection URL." >&2
  exit 2
fi
if [[ ! "$AGE_RECIPIENT" =~ ^age1[0-9a-z]+$ ]]; then
  echo "AGE_RECIPIENT must be an age public recipient (age1...). Private keys are never accepted here." >&2
  exit 2
fi
if [[ ! "$BACKUP_S3_BUCKET" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo "BACKUP_S3_BUCKET must be a bucket name, not a URL or path." >&2
  exit 2
fi
command -v pg_dump >/dev/null
command -v age >/dev/null
command -v aws >/dev/null

work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
filename="funeral-smart-postgresql-${timestamp}.dump.age"
local_backup="$work_dir/$filename"
local_checksum="$work_dir/$filename.sha256"
object_prefix="s3://${BACKUP_S3_BUCKET%/}/funeral-smart/postgresql"

echo "Creating PostgreSQL custom-format dump and encrypting directly to age..."
pg_dump --no-password --format=custom --no-owner --no-acl "$DATABASE_URL" | age --recipient "$AGE_RECIPIENT" --output "$local_backup"
test -s "$local_backup"
(
  cd "$work_dir"
  sha256sum "$filename" > "$filename.sha256"
)

aws_args=()
if [[ -n "${BACKUP_S3_ENDPOINT:-}" ]]; then
  aws_args+=(--endpoint-url "$BACKUP_S3_ENDPOINT")
fi
remote_backup="$object_prefix/$filename"
remote_checksum="$remote_backup.sha256"

echo "Uploading encrypted backup and checksum..."
aws "${aws_args[@]}" s3 cp "$local_backup" "$remote_backup" --only-show-errors
aws "${aws_args[@]}" s3 cp "$local_checksum" "$remote_checksum" --only-show-errors

echo "Downloading encrypted object again to verify remote integrity..."
aws "${aws_args[@]}" s3 cp "$remote_backup" "$work_dir/remote-$filename" --only-show-errors
remote_hash="$(sha256sum "$work_dir/remote-$filename" | awk '{print $1}')"
local_hash="$(sha256sum "$local_backup" | awk '{print $1}')"
if [[ "$remote_hash" != "$local_hash" ]]; then
  echo "Remote backup checksum mismatch; refusing to report success." >&2
  exit 1
fi

echo "Encrypted PostgreSQL backup uploaded and verified."
echo "UTC timestamp: $timestamp"
echo "Object: $remote_backup"
echo "SHA-256: $local_hash"
