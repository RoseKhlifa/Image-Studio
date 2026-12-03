package backend

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"

	"image-studio/shared/updater"
)

// Release assets name the portable Windows build after its version, for
// example image-studio-1.4.1-windows-amd64.exe. An in-app update replaces
// that file in place, so the new version would carry on under the old
// version's name. Right after the update the new version renames itself to
// its own release name. A name the user chose is kept.
var portableReleaseName = regexp.MustCompile(`(?i)^image-studio-(.+)-windows-(amd64|arm64)\.exe$`)

var (
	// renamedAppExecutable is the executable's path after it renamed itself;
	// Windows keeps reporting the path the process was started from.
	renamedAppExecutable atomic.Pointer[string]
	// appUpdateRenamedFrom is the file name the executable had before this
	// launch renamed it, for the "updated" notice.
	appUpdateRenamedFrom atomic.Pointer[string]
)

// portableUpdateFileName returns the release name of version for arch when
// name is the release name of another version, and "" to keep name.
func portableUpdateFileName(name, version, arch string) string {
	match := portableReleaseName.FindStringSubmatch(name)
	if match == nil || !strings.EqualFold(match[2], arch) {
		return ""
	}
	named, err := updater.ParseVersion(match[1])
	if err != nil {
		return ""
	}
	running, err := updater.ParseVersion(version)
	if err != nil || named.String() == running.String() {
		return ""
	}
	return fmt.Sprintf("image-studio-%s-windows-%s.exe", running.String(), strings.ToLower(match[2]))
}

// renameUpdatedPortableExecutable gives exe the release name of version and
// returns the new path. It returns "" and leaves exe alone when the name
// stays: a name the user chose, the right name already, or a file with the
// new name already in the folder.
func renameUpdatedPortableExecutable(exe, version, arch string) string {
	name := portableUpdateFileName(filepath.Base(exe), version, arch)
	if name == "" {
		return ""
	}
	target := filepath.Join(filepath.Dir(exe), name)
	if _, err := os.Lstat(target); !errors.Is(err, os.ErrNotExist) {
		return ""
	}
	if err := os.Rename(exe, target); err != nil {
		return ""
	}
	return target
}

func recordAppUpdateRename(from string) {
	appUpdateRenamedFrom.Store(&from)
}

func appUpdateRenamedFromName() string {
	if from := appUpdateRenamedFrom.Load(); from != nil {
		return *from
	}
	return ""
}
