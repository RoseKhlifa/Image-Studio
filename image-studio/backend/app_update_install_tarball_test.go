package backend

import (
	"archive/tar"
	"compress/gzip"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

type tarEntry struct {
	name     string
	body     string
	typeflag byte
}

func writeTarGz(t *testing.T, file string, entries ...tarEntry) {
	t.Helper()
	out, err := os.Create(file)
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	gz := gzip.NewWriter(out)
	archive := tar.NewWriter(gz)
	for _, e := range entries {
		header := &tar.Header{Name: e.name, Mode: 0o755, Size: int64(len(e.body)), Typeflag: e.typeflag}
		if e.typeflag == 0 {
			header.Typeflag = tar.TypeReg
		}
		if header.Typeflag != tar.TypeReg {
			header.Size = 0
		}
		if err := archive.WriteHeader(header); err != nil {
			t.Fatal(err)
		}
		if header.Typeflag == tar.TypeReg {
			if _, err := archive.Write([]byte(e.body)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestInstallLinuxExecutableReplacesTheProgram(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "image-studio")
	if err := os.WriteFile(exe, []byte("old version"), 0o750); err != nil {
		t.Fatal(err)
	}
	pkg := filepath.Join(t.TempDir(), "update.tar.gz")
	writeTarGz(t, pkg,
		tarEntry{name: "README", body: "not this"},
		tarEntry{name: "./image-studio", body: "new version"},
	)

	if err := installLinuxExecutable(pkg, exe); err != nil {
		t.Fatal(err)
	}
	assertFileContent(t, exe, "new version")
	if runtime.GOOS != "windows" {
		if info, err := os.Stat(exe); err != nil || info.Mode().Perm() != 0o750 {
			t.Fatalf("mode = %v, %v; want the previous 0750", info.Mode(), err)
		}
	}
	assertNoStaging(t, dir)
}

func TestInstallLinuxExecutableKeepsTheProgramWhenTheArchiveIsBad(t *testing.T) {
	for name, write := range map[string]func(t *testing.T, pkg string){
		"missing program": func(t *testing.T, pkg string) {
			writeTarGz(t, pkg, tarEntry{name: "other", body: "x"})
		},
		"program is a directory": func(t *testing.T, pkg string) {
			writeTarGz(t, pkg, tarEntry{name: "image-studio/", typeflag: tar.TypeDir})
		},
		"program is a link": func(t *testing.T, pkg string) {
			writeTarGz(t, pkg, tarEntry{name: "image-studio", typeflag: tar.TypeSymlink})
		},
		"not gzip": func(t *testing.T, pkg string) {
			if err := os.WriteFile(pkg, []byte("plain bytes"), 0o644); err != nil {
				t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			exe := filepath.Join(dir, "image-studio")
			if err := os.WriteFile(exe, []byte("old version"), 0o755); err != nil {
				t.Fatal(err)
			}
			pkg := filepath.Join(t.TempDir(), "update.tar.gz")
			write(t, pkg)
			if err := installLinuxExecutable(pkg, exe); err == nil || appUpdateErrorMessage(err) != "解压更新包失败" {
				t.Fatalf("error = %v", err)
			}
			assertFileContent(t, exe, "old version")
			assertNoStaging(t, dir)
		})
	}
}
