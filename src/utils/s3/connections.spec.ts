import { describe, expect, it } from "vitest"
import {
  findEquivalentS3Profile,
  findSelectedS3Profile,
  isSameS3Connection,
  normalizeS3Connection,
  normalizeS3Scope,
  normalizeS3UploadTimeoutSec,
  planLegacyS3Migration,
  toS3RuntimeConfig,
} from "./connections"
import { DEFAULT_UPLOAD_TIMEOUT_SEC } from "./types"
import type { S3Config } from "./types"

function config(overrides: Partial<S3Config> = {}): S3Config {
  return {
    endpoint: "https://minio.example.com/",
    accessKey: "ak",
    secretKey: "sk",
    bucket: "notes",
    region: "us-east-1",
    pathStyle: true,
    useSSL: true,
    allowSelfSigned: false,
    prefix: "siyuan-backup/",
    uploadTimeoutSec: 240,
    ...overrides,
  }
}

describe("shared S3 connection profiles", () => {
  it("compares only connection identity, not each feature's prefix or timeout", () => {
    const backup = config({ prefix: "siyuan-backup/", uploadTimeoutSec: 600 })
    const fm = config({
      endpoint: "minio.example.com",
      prefix: "",
      uploadTimeoutSec: 30,
    })
    expect(isSameS3Connection(backup, fm)).toBe(true)
  })

  it("keeps different endpoint, bucket, credentials or TLS policy as separate profiles", () => {
    const base = config()
    expect(isSameS3Connection(base, config({ bucket: "other" }))).toBe(false)
    expect(isSameS3Connection(base, config({ accessKey: "other" }))).toBe(false)
    expect(isSameS3Connection(base, config({ allowSelfSigned: true }))).toBe(false)
    expect(isSameS3Connection(base, config({ endpoint: "ceph.example.com" }))).toBe(false)
  })

  it("uses one legacy profile for equal connections and two for genuinely different ones", () => {
    const shared = planLegacyS3Migration(
      config({ prefix: "backup-root/", uploadTimeoutSec: 90 }),
      config({ prefix: "", uploadTimeoutSec: 720 }),
    )
    expect(shared.profiles).toHaveLength(1)
    expect(shared.fileManagerProfileId).toBe(shared.backupProfileId)
    expect(shared.profiles[0]).not.toHaveProperty("prefix")
    expect(shared.profiles[0]).not.toHaveProperty("uploadTimeoutSec")

    const separate = planLegacyS3Migration(config(), config({ bucket: "other" }))
    expect(separate.profiles).toHaveLength(2)
    expect(separate.profiles.map((profile) => profile.bucket)).toEqual(["notes", "other"])
    expect(separate.fileManagerProfileId).not.toBe(separate.backupProfileId)
  })

  it("handles migration when only one feature ever saved a config", () => {
    const onlyBackup = planLegacyS3Migration(config(), null)
    expect(onlyBackup.profiles).toHaveLength(1)
    expect(onlyBackup.backupProfileId).toBe(onlyBackup.profiles[0].id)
    expect(onlyBackup.fileManagerProfileId).toBe("")

    const onlyFm = planLegacyS3Migration(null, config({ prefix: "browse/" }))
    expect(onlyFm.profiles).toHaveLength(1)
    expect(onlyFm.backupProfileId).toBe("")
    expect(onlyFm.fileManagerProfileId).toBe(onlyFm.profiles[0].id)
  })

  it("normalizes legacy defaults and timeout without inventing a second profile", () => {
    const normalized = normalizeS3Connection({
      endpoint: " https://s3.example.com/// ",
      bucket: " notes ",
      allowSelfSigned: undefined,
    })
    expect(normalized.endpoint).toBe("s3.example.com")
    expect(normalized.bucket).toBe("notes")
    expect(normalized.allowSelfSigned).toBe(true)
    expect(normalizeS3UploadTimeoutSec("120.4")).toBe(120)
    expect(normalizeS3UploadTimeoutSec(0)).toBe(DEFAULT_UPLOAD_TIMEOUT_SEC)
    expect(normalizeS3UploadTimeoutSec("bad")).toBe(DEFAULT_UPLOAD_TIMEOUT_SEC)
  })

  it("never falls back to another profile when the selected id is missing", () => {
    const plans = planLegacyS3Migration(config(), null)
    expect(findSelectedS3Profile(plans.profiles, normalizeS3Scope({ profileId: "" }))).toBeNull()
    expect(findSelectedS3Profile(plans.profiles, normalizeS3Scope({
      profileId: "gone",
      prefix: "x",
      uploadTimeoutSec: 30,
    }))).toBeNull()
    expect(findEquivalentS3Profile(plans.profiles, config({ prefix: "", uploadTimeoutSec: 1 })))
      .toBe(plans.profiles[0])
  })

  it("lets a feature keep its own prefix and timeout while sharing credentials", () => {
    const plan = planLegacyS3Migration(config(), null)
    const runtime = toS3RuntimeConfig(plan.profiles[0], normalizeS3Scope({
      profileId: plan.profiles[0].id,
      prefix: "browse/",
      uploadTimeoutSec: 45,
    }))
    expect(runtime.accessKey).toBe("ak")
    expect(runtime.prefix).toBe("browse/")
    expect(runtime.uploadTimeoutSec).toBe(45)
  })
})
