import { describe, expect, it } from "vitest"
import {
  configToDraft,
  draftToS3Config,
  profileScopeToDraft,
  toS3ConnectionPatch,
} from "./profileDraft"
import {
  DEFAULT_S3_CONFIG,
  DEFAULT_S3_CONNECTION,
  DEFAULT_UPLOAD_TIMEOUT_SEC,
} from "./types"
import type {
  S3Config,
  S3ConnectionEditorModel,
  S3ConnectionProfile,
} from "./types"

function draft(overrides: Partial<S3ConnectionEditorModel> = {}): S3ConnectionEditorModel {
  return {
    profileId: "p1",
    profileName: "minio",
    endpoint: "https://minio.example.com/",
    accessKey: "ak",
    secretKey: "sk",
    bucket: "notes",
    region: "us-east-1",
    pathStyle: true,
    useSSL: true,
    allowSelfSigned: false,
    prefix: "backup/",
    uploadTimeoutSec: 120,
    ...overrides,
  }
}

function config(overrides: Partial<S3Config> = {}): S3Config {
  return {
    endpoint: "s3.example.com",
    accessKey: "ak",
    secretKey: "sk",
    bucket: "notes",
    region: "us-east-1",
    pathStyle: false,
    useSSL: true,
    allowSelfSigned: false,
    prefix: "backup/",
    uploadTimeoutSec: 300,
    ...overrides,
  }
}

function profile(overrides: Partial<S3ConnectionProfile> = {}): S3ConnectionProfile {
  return {
    id: "p1",
    name: "MinIO",
    endpoint: "minio.example.com",
    accessKey: "ak",
    secretKey: "sk",
    bucket: "notes",
    region: "us-east-1",
    pathStyle: true,
    useSSL: false,
    allowSelfSigned: true,
    ...overrides,
  }
}

describe("draftToS3Config", () => {
  it("copies connection fields and feature scope, rounding the timeout", () => {
    const input = draft({ uploadTimeoutSec: "120.4" })
    expect(draftToS3Config(input)).toEqual({
      endpoint: "https://minio.example.com/",
      accessKey: "ak",
      secretKey: "sk",
      bucket: "notes",
      region: "us-east-1",
      pathStyle: true,
      useSSL: true,
      allowSelfSigned: false,
      prefix: "backup/",
      uploadTimeoutSec: 120,
    })
  })

  it("falls back to the default timeout for empty or invalid input", () => {
    expect(draftToS3Config(draft({ uploadTimeoutSec: "" })).uploadTimeoutSec)
      .toBe(DEFAULT_UPLOAD_TIMEOUT_SEC)
    expect(draftToS3Config(draft({ uploadTimeoutSec: "abc" })).uploadTimeoutSec)
      .toBe(DEFAULT_UPLOAD_TIMEOUT_SEC)
    expect(draftToS3Config(draft({ uploadTimeoutSec: 0 })).uploadTimeoutSec)
      .toBe(DEFAULT_UPLOAD_TIMEOUT_SEC)
    expect(draftToS3Config(draft({ uploadTimeoutSec: -5 })).uploadTimeoutSec)
      .toBe(DEFAULT_UPLOAD_TIMEOUT_SEC)
  })

  it("is pure: never writes the normalized timeout back into the draft", () => {
    const input = draft({ uploadTimeoutSec: "90.6" })
    const result = draftToS3Config(input)
    expect(result.uploadTimeoutSec).toBe(91)
    expect(input.uploadTimeoutSec).toBe("90.6")
  })

  it("passes an undefined allowSelfSigned through without inventing a policy", () => {
    expect(draftToS3Config(draft({ allowSelfSigned: undefined })).allowSelfSigned).toBeUndefined()
    expect(draftToS3Config(draft({ allowSelfSigned: true })).allowSelfSigned).toBe(true)
  })
})

describe("toS3ConnectionPatch", () => {
  it("extracts only the connection fields from S3Config", () => {
    const runtimeConfig: S3Config = {
      ...config(),
      prefix: "other/",
      uploadTimeoutSec: 30,
    }
    const patch = toS3ConnectionPatch(runtimeConfig)
    expect(patch).toEqual({
      endpoint: "s3.example.com",
      accessKey: "ak",
      secretKey: "sk",
      bucket: "notes",
      region: "us-east-1",
      pathStyle: false,
      useSSL: true,
      allowSelfSigned: false,
    })
    expect(patch).not.toHaveProperty("prefix")
    expect(patch).not.toHaveProperty("uploadTimeoutSec")
    expect(patch).not.toHaveProperty("id")
    expect(patch).not.toHaveProperty("name")
  })

  it("returns a copy and keeps legacy undefined allowSelfSigned", () => {
    const input = { ...config(), allowSelfSigned: undefined }
    const patch = toS3ConnectionPatch(input)
    expect(patch).not.toBe(input)
    expect(patch.allowSelfSigned).toBeUndefined()
    expect(input.allowSelfSigned).toBeUndefined()
  })
})

describe("profileScopeToDraft", () => {
  it("projects the selected profile and the feature scope into one draft", () => {
    expect(
      profileScopeToDraft(
        profile({ endpoint: "minio.example.com", useSSL: false }),
        { prefix: "browse/", uploadTimeoutSec: 45 },
      ),
    ).toEqual({
      profileId: "p1",
      profileName: "MinIO",
      endpoint: "minio.example.com",
      accessKey: "ak",
      secretKey: "sk",
      bucket: "notes",
      region: "us-east-1",
      pathStyle: true,
      useSSL: false,
      allowSelfSigned: true,
      prefix: "browse/",
      uploadTimeoutSec: 45,
    })
  })

  it("uses default connection fields and empty identity when no profile is selected", () => {
    const result = profileScopeToDraft(null, { prefix: "", uploadTimeoutSec: 30 })
    expect(result.profileId).toBe("")
    expect(result.profileName).toBe("")
    expect(result.endpoint).toBe(DEFAULT_S3_CONNECTION.endpoint)
    expect(result.region).toBe(DEFAULT_S3_CONNECTION.region)
    expect(result.pathStyle).toBe(DEFAULT_S3_CONNECTION.pathStyle)
    expect(result.useSSL).toBe(DEFAULT_S3_CONNECTION.useSSL)
    expect(result.allowSelfSigned).toBe(true)
    expect(result.prefix).toBe("")
    expect(result.uploadTimeoutSec).toBe(30)
  })

  it("keeps prefix and timeout owned by the feature scope", () => {
    const strayProfile = {
      ...profile(),
      prefix: "stray/",
      uploadTimeoutSec: 999,
    } as S3ConnectionProfile
    const result = profileScopeToDraft(strayProfile, { prefix: "scope/", uploadTimeoutSec: 60 })
    expect(result.prefix).toBe("scope/")
    expect(result.uploadTimeoutSec).toBe(60)
  })

  it("treats a legacy profile without allowSelfSigned as enabled", () => {
    const legacy = { ...profile(), allowSelfSigned: undefined }
    expect(profileScopeToDraft(legacy, { prefix: "", uploadTimeoutSec: 240 }).allowSelfSigned)
      .toBe(true)
  })

  it("does not mutate its inputs", () => {
    const selected = profile()
    const scope = { prefix: "browse/", uploadTimeoutSec: 45 }
    profileScopeToDraft(selected, scope)
    expect(selected).toEqual(profile())
    expect(scope).toEqual({ prefix: "browse/", uploadTimeoutSec: 45 })
  })
})

describe("configToDraft", () => {
  it("hydrates the backup form from runtime config and profile label", () => {
    expect(configToDraft(config(), "p1", "MinIO")).toEqual({
      profileId: "p1",
      profileName: "MinIO",
      endpoint: "s3.example.com",
      accessKey: "ak",
      secretKey: "sk",
      bucket: "notes",
      region: "us-east-1",
      pathStyle: false,
      useSSL: true,
      allowSelfSigned: false,
      prefix: "backup/",
      uploadTimeoutSec: 300,
    })
  })

  it("normalizes legacy timeout and enables allowSelfSigned when the field is missing", () => {
    const legacy = { ...config({ uploadTimeoutSec: 0 }), allowSelfSigned: undefined }
    const result = configToDraft(legacy, "", "")
    expect(result.allowSelfSigned).toBe(true)
    expect(result.uploadTimeoutSec).toBe(DEFAULT_UPLOAD_TIMEOUT_SEC)
    expect(result.profileId).toBe("")
    expect(result.profileName).toBe("")
  })

  it("defaults to the shared config shape when fields are empty", () => {
    const result = configToDraft(
      { ...DEFAULT_S3_CONFIG, allowSelfSigned: undefined },
      "p1",
      "MinIO",
    )
    expect(result.endpoint).toBe(DEFAULT_S3_CONFIG.endpoint)
    expect(result.prefix).toBe(DEFAULT_S3_CONFIG.prefix)
    expect(result.uploadTimeoutSec).toBe(DEFAULT_S3_CONFIG.uploadTimeoutSec)
    expect(result.allowSelfSigned).toBe(true)
  })
})
