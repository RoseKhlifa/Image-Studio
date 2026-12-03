package updater

import (
	"crypto/sha256"
	"encoding/binary"
	"fmt"
)

// InstallKind says how the running copy was installed, which decides whether
// and how it can update itself.
type InstallKind string

const (
	KindWindowsInstaller InstallKind = "windows-installer"
	KindWindowsPortable  InstallKind = "windows-portable"
	KindWindowsStore     InstallKind = "windows-msix"
	KindMacOS            InstallKind = "macos"
	KindLinux            InstallKind = "linux"
	KindAndroid          InstallKind = "android"
	KindUnknown          InstallKind = "unknown"
)

// Target is the running install: its kind and the manifest file it updates
// from. An empty FileKey means the user has to download the update manually.
type Target struct {
	Kind    InstallKind
	FileKey string
	// Reason explains an empty FileKey to the user.
	Reason string
}

// CheckOptions are the per-check inputs to Evaluate.
type CheckOptions struct {
	CurrentVersion string
	Target         Target
	// RolloutBucket is 0-99, derived from a random per-install ID.
	RolloutBucket int
	// Manual checks (the user pressed "check for updates") skip staged
	// rollout holds.
	Manual bool
}

// Offer is the outcome of comparing a manifest with the running app.
type Offer struct {
	Available      bool
	CurrentVersion string
	Version        string
	// Required is true when the running version is below minimumVersion.
	Required bool
	// HeldByRollout is true when a newer version exists but this install is
	// outside the staged rollout for an automatic check.
	HeldByRollout bool
	// AutoInstall is true when the update can be downloaded and installed
	// in-app; otherwise ManualReason explains why the user must download it.
	AutoInstall  bool
	ManualReason string
	FileKey      string
	File         File
}

// Evaluate decides whether the manifest offers an update for this install.
func Evaluate(m *Manifest, opts CheckOptions) (Offer, error) {
	current, err := ParseVersion(opts.CurrentVersion)
	if err != nil {
		return Offer{}, fmt.Errorf("current version: %w", err)
	}
	latest := m.ParsedVersion()
	offer := Offer{CurrentVersion: current.String(), Version: m.Version}

	if latest.Compare(current) <= 0 {
		return offer, nil
	}
	// CI builds such as 1.4.0-ci.30.1+sha are testers' builds of the release
	// with the same core version; do not nag them to "update" to it.
	if current.IsPrerelease() && current.Core() == latest.Core() && !latest.IsPrerelease() {
		return offer, nil
	}
	if m.MinimumVersion != "" {
		minimum, _ := ParseVersion(m.MinimumVersion)
		offer.Required = current.Compare(minimum) < 0
	}
	if !opts.Manual && !offer.Required && !InRollout(m.Rollout, opts.RolloutBucket) {
		offer.HeldByRollout = true
		return offer, nil
	}
	offer.Available = true

	switch {
	case opts.Target.FileKey == "":
		offer.ManualReason = opts.Target.Reason
		if offer.ManualReason == "" {
			offer.ManualReason = "当前安装方式不支持应用内更新"
		}
	case m.KindDisabled(string(opts.Target.Kind)):
		offer.ManualReason = "应用内更新已暂时关闭，请前往下载页更新"
	default:
		file, ok := m.Files[opts.Target.FileKey]
		if !ok {
			offer.ManualReason = "这个版本没有提供当前平台的更新包"
			break
		}
		offer.AutoInstall = true
		offer.FileKey = opts.Target.FileKey
		offer.File = file
	}
	return offer, nil
}

// InRollout reports whether bucket (0-99) falls inside rollout percent.
// A nil rollout means 100%.
func InRollout(rollout *int, bucket int) bool {
	if rollout == nil {
		return true
	}
	return bucket < *rollout
}

// RolloutBucket maps an install ID and release version to 0-99. Mixing in
// the version reshuffles who gets each release first.
func RolloutBucket(installID, version string) int {
	sum := sha256.Sum256([]byte(installID + "\x00" + version))
	return int(binary.BigEndian.Uint32(sum[:4]) % 100)
}
