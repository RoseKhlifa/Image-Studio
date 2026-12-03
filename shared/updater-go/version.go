// Package updater implements the signed update manifest used by Image Studio's
// in-app updater: parsing and validation, ECDSA signature checks, update
// policy (rollout, kill switch, minimum version) and resumable downloads.
package updater

import (
	"fmt"
	"strconv"
	"strings"
)

// Version is a semantic version. Build metadata is kept for display but
// ignored when comparing, as required by semver.
type Version struct {
	Major      int
	Minor      int
	Patch      int
	Prerelease []string
	Build      string
}

// ParseVersion parses "1.4.0", "v1.4.0", "1.4.0-beta.1" or
// "1.4.0-ci.30.1+0f9cea06197e".
func ParseVersion(input string) (Version, error) {
	value := strings.TrimSpace(input)
	value = strings.TrimPrefix(strings.TrimPrefix(value, "v"), "V")
	if value == "" {
		return Version{}, fmt.Errorf("empty version")
	}
	var v Version
	if idx := strings.IndexByte(value, '+'); idx >= 0 {
		v.Build = value[idx+1:]
		if !validIdentifiers(v.Build) {
			return Version{}, fmt.Errorf("invalid build metadata in version %q", input)
		}
		value = value[:idx]
	}
	if idx := strings.IndexByte(value, '-'); idx >= 0 {
		pre := value[idx+1:]
		if !validIdentifiers(pre) {
			return Version{}, fmt.Errorf("invalid prerelease in version %q", input)
		}
		v.Prerelease = strings.Split(pre, ".")
		value = value[:idx]
	}
	parts := strings.Split(value, ".")
	if len(parts) != 3 {
		return Version{}, fmt.Errorf("version %q must have three numeric parts", input)
	}
	numbers := [3]int{}
	for i, part := range parts {
		n, ok := parseNumber(part)
		if !ok {
			return Version{}, fmt.Errorf("invalid number %q in version %q", part, input)
		}
		numbers[i] = n
	}
	v.Major, v.Minor, v.Patch = numbers[0], numbers[1], numbers[2]
	return v, nil
}

// MustParseVersion is ParseVersion for constants in tests and tools.
func MustParseVersion(input string) Version {
	v, err := ParseVersion(input)
	if err != nil {
		panic(err)
	}
	return v
}

// Core returns "major.minor.patch".
func (v Version) Core() string {
	return fmt.Sprintf("%d.%d.%d", v.Major, v.Minor, v.Patch)
}

// String returns the canonical form without a "v" prefix.
func (v Version) String() string {
	s := v.Core()
	if len(v.Prerelease) > 0 {
		s += "-" + strings.Join(v.Prerelease, ".")
	}
	if v.Build != "" {
		s += "+" + v.Build
	}
	return s
}

// IsPrerelease reports whether the version carries a prerelease suffix, which
// is how CI builds are labelled (for example 1.4.0-ci.30.1+sha).
func (v Version) IsPrerelease() bool {
	return len(v.Prerelease) > 0
}

// Compare returns -1, 0 or 1 following semver precedence rules.
func (v Version) Compare(other Version) int {
	if c := compareInt(v.Major, other.Major); c != 0 {
		return c
	}
	if c := compareInt(v.Minor, other.Minor); c != 0 {
		return c
	}
	if c := compareInt(v.Patch, other.Patch); c != 0 {
		return c
	}
	return comparePrerelease(v.Prerelease, other.Prerelease)
}

func compareInt(a, b int) int {
	switch {
	case a > b:
		return 1
	case a < b:
		return -1
	default:
		return 0
	}
}

func comparePrerelease(a, b []string) int {
	switch {
	case len(a) == 0 && len(b) == 0:
		return 0
	case len(a) == 0:
		return 1
	case len(b) == 0:
		return -1
	}
	for i := 0; i < len(a) && i < len(b); i++ {
		if a[i] == b[i] {
			continue
		}
		an, aNum := parseNumber(a[i])
		bn, bNum := parseNumber(b[i])
		switch {
		case aNum && bNum:
			return compareInt(an, bn)
		case aNum:
			return -1
		case bNum:
			return 1
		case a[i] > b[i]:
			return 1
		default:
			return -1
		}
	}
	return compareInt(len(a), len(b))
}

func parseNumber(s string) (int, bool) {
	if s == "" || len(s) > 9 {
		return 0, false
	}
	for _, ch := range s {
		if ch < '0' || ch > '9' {
			return 0, false
		}
	}
	n, err := strconv.Atoi(s)
	return n, err == nil
}

func validIdentifiers(s string) bool {
	if s == "" {
		return false
	}
	for _, ident := range strings.Split(s, ".") {
		if ident == "" {
			return false
		}
		for _, ch := range ident {
			if !(ch >= '0' && ch <= '9' || ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z' || ch == '-') {
				return false
			}
		}
	}
	return true
}
