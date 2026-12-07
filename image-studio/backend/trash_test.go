package backend

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// 这些测试绝不碰真实的回收站：freedesktop 的那套实现把目录当参数传进来，用临时
// 目录测；Windows / macOS 的系统调用换成假的 moveToTrashFunc，一次都不会真的执行。

func TestXDGTrashDir(t *testing.T) {
	// XDG_DATA_HOME 设了就用它。
	got, err := xdgTrashDir("/home/u/.local/share", "/home/u")
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join("/home/u/.local/share", "Trash"); got != want {
		t.Fatalf("trash dir = %q, want %q", got, want)
	}
	// 没设过就回到 ~/.local/share/Trash。
	got, err = xdgTrashDir("", "/home/u")
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join("/home/u", ".local", "share", "Trash"); got != want {
		t.Fatalf("fallback trash dir = %q, want %q", got, want)
	}
	// 相对路径的 XDG_DATA_HOME 按规范要忽略。
	got, err = xdgTrashDir("relative/path", "/home/u")
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join("/home/u", ".local", "share", "Trash"); got != want {
		t.Fatalf("relative XDG_DATA_HOME should be ignored, got %q", got)
	}
	// 两个都没有：报错，调用方据此报失败、不动文件。
	if _, err := xdgTrashDir("  ", " "); err == nil {
		t.Fatal("expected an error when neither HOME nor XDG_DATA_HOME is set")
	}
}

func TestTrashInfoContents(t *testing.T) {
	at := time.Date(2026, 12, 7, 9, 5, 3, 0, time.Local)
	got := trashInfoContents("/home/u/Image Studio/images/a b+c#d.png", at)
	want := "[Trash Info]\nPath=/home/u/Image%20Studio/images/a%20b%2Bc%23d.png\nDeletionDate=2026-12-07T09:05:03\n"
	if got != want {
		t.Fatalf("trashinfo =\n%q\nwant\n%q", got, want)
	}
	// 分隔符保持原样，unreserved 字符不转义，中文按 UTF-8 逐字节转义。
	if got := encodeTrashInfoPath("/a/b-c_d.e~f/猫.png"); got != "/a/b-c_d.e~f/%E7%8C%AB.png" {
		t.Fatalf("encoded path = %q", got)
	}
}

func TestTrashCandidateName(t *testing.T) {
	for _, tc := range []struct{ base, want string }{
		{"a.png", "a.png"},
		{"no-ext", "no-ext"},
	} {
		if got := trashCandidateName(tc.base, 1); got != tc.want {
			t.Fatalf("attempt 1 of %q = %q, want %q", tc.base, got, tc.want)
		}
	}
	if got := trashCandidateName("a.png", 2); got != "a-2.png" {
		t.Fatalf("attempt 2 = %q, want a-2.png", got)
	}
	if got := trashCandidateName("no-ext", 3); got != "no-ext-3" {
		t.Fatalf("attempt 3 = %q, want no-ext-3", got)
	}
	// 多个点只换最后一段扩展名。
	if got := trashCandidateName("a.b.png", 2); got != "a.b-2.png" {
		t.Fatalf("multi-dot attempt 2 = %q, want a.b-2.png", got)
	}
}

func TestTrashItemInDirMovesFileAndWritesInfo(t *testing.T) {
	work := t.TempDir()
	trash := filepath.Join(t.TempDir(), "Trash")
	source := filepath.Join(work, "cat.png")
	if err := os.WriteFile(source, []byte("png-bytes"), secureFileMode); err != nil {
		t.Fatal(err)
	}

	moved, err := trashItemInDir(source, trash, time.Date(2026, 12, 7, 10, 0, 0, 0, time.Local))
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(trash, "files", "cat.png"); moved != want {
		t.Fatalf("moved to %q, want %q", moved, want)
	}
	// 文件搬走了，内容没变。
	if _, err := os.Stat(source); !os.IsNotExist(err) {
		t.Fatalf("source should be gone, stat err = %v", err)
	}
	data, err := os.ReadFile(moved)
	if err != nil || string(data) != "png-bytes" {
		t.Fatalf("moved file = %q (%v)", string(data), err)
	}
	// info 文件记下了原来的位置，文件管理器的「还原」才能用。
	info, err := os.ReadFile(filepath.Join(trash, "info", "cat.png.trashinfo"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(info), "[Trash Info]") || !strings.Contains(string(info), "DeletionDate=2026-12-07T10:00:00") {
		t.Fatalf("unexpected trashinfo:\n%s", string(info))
	}
	absSource, _ := filepath.Abs(source)
	if !strings.Contains(string(info), "Path="+encodeTrashInfoPath(absSource)) {
		t.Fatalf("trashinfo does not record the original path:\n%s", string(info))
	}
}

func TestTrashItemInDirRenamesOnCollision(t *testing.T) {
	work := t.TempDir()
	trash := filepath.Join(t.TempDir(), "Trash")
	for i := 0; i < 3; i++ {
		source := filepath.Join(work, "same.png")
		if err := os.WriteFile(source, []byte{byte(i)}, secureFileMode); err != nil {
			t.Fatal(err)
		}
		if _, err := trashItemInDir(source, trash, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	// 重名的加后缀，前面的不会被覆盖。
	for name, want := range map[string]byte{"same.png": 0, "same-2.png": 1, "same-3.png": 2} {
		data, err := os.ReadFile(filepath.Join(trash, "files", name))
		if err != nil {
			t.Fatalf("%s missing: %v", name, err)
		}
		if len(data) != 1 || data[0] != want {
			t.Fatalf("%s = %v, want [%d]", name, data, want)
		}
		if _, err := os.Stat(filepath.Join(trash, "info", name+".trashinfo")); err != nil {
			t.Fatalf("info for %s missing: %v", name, err)
		}
	}
}

func TestTrashItemInDirSkipsNameLeftByALostInfoFile(t *testing.T) {
	work := t.TempDir()
	trash := filepath.Join(t.TempDir(), "Trash")
	// files 里已经有个同名的残留（info 丢了），不能覆盖它。
	if err := os.MkdirAll(filepath.Join(trash, "files"), secureDirMode); err != nil {
		t.Fatal(err)
	}
	leftover := filepath.Join(trash, "files", "a.png")
	if err := os.WriteFile(leftover, []byte("leftover"), secureFileMode); err != nil {
		t.Fatal(err)
	}
	source := filepath.Join(work, "a.png")
	if err := os.WriteFile(source, []byte("fresh"), secureFileMode); err != nil {
		t.Fatal(err)
	}
	moved, err := trashItemInDir(source, trash, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(moved) != "a-2.png" {
		t.Fatalf("moved to %q, want a-2.png", moved)
	}
	if data, _ := os.ReadFile(leftover); string(data) != "leftover" {
		t.Fatalf("leftover file was overwritten: %q", string(data))
	}
}

func TestTrashItemInDirRefusesDirectoriesAndMissingFiles(t *testing.T) {
	trash := filepath.Join(t.TempDir(), "Trash")
	dir := t.TempDir()
	if _, err := trashItemInDir(dir, trash, time.Now()); err == nil {
		t.Fatal("expected a folder to be refused")
	}
	if _, err := trashItemInDir(filepath.Join(dir, "nope.png"), trash, time.Now()); err == nil {
		t.Fatal("expected a missing file to be refused")
	}
	// 失败时不留下半个 info 文件。
	if entries, err := os.ReadDir(filepath.Join(trash, "info")); err == nil && len(entries) > 0 {
		t.Fatalf("info dir should be empty, has %d entries", len(entries))
	}
}

func TestTrashItemInDirKeepsFileWhenTheMoveFails(t *testing.T) {
	work := t.TempDir()
	trash := filepath.Join(t.TempDir(), "Trash")
	source := filepath.Join(work, "a.png")
	if err := os.WriteFile(source, []byte("keep me"), secureFileMode); err != nil {
		t.Fatal(err)
	}
	// files 占成一个普通文件，MkdirAll 就会失败，等于回收站不可用。
	if err := os.MkdirAll(trash, secureDirMode); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(trash, "files"), []byte("not a dir"), secureFileMode); err != nil {
		t.Fatal(err)
	}
	if _, err := trashItemInDir(source, trash, time.Now()); err == nil {
		t.Fatal("expected an unusable trash dir to fail")
	}
	// 关键：移不动就原地不动，绝不永久删除。
	if data, err := os.ReadFile(source); err != nil || string(data) != "keep me" {
		t.Fatalf("source must stay put, got %q (%v)", string(data), err)
	}
}

// --- MoveImagesToTrash：路径校验和逐个报告 --------------------------------

// fakeTrash 把真正的系统调用换掉，并记下被要求处理的路径。
func fakeTrash(t *testing.T, fail map[string]error) *[]string {
	t.Helper()
	calls := []string{}
	original := moveToTrashFunc
	moveToTrashFunc = func(path string) error {
		calls = append(calls, path)
		if err, ok := fail[strings.ToLower(filepath.Base(path))]; ok {
			return err
		}
		return nil
	}
	t.Cleanup(func() { moveToTrashFunc = original })
	return &calls
}

func managedTrashService(t *testing.T) (*Service, string) {
	t.Helper()
	t.Setenv("HOME", t.TempDir())
	svc := NewService()
	root := t.TempDir()
	svc.addTrustedOutputRoot(root)
	images := imagesSubdir(root)
	if err := os.MkdirAll(images, secureDirMode); err != nil {
		t.Fatal(err)
	}
	return svc, images
}

func writeManagedImage(t *testing.T, dir, name string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte("png"), secureFileMode); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestMoveImagesToTrashRejectsPathsOutsideManagedDirs(t *testing.T) {
	svc, images := managedTrashService(t)
	calls := fakeTrash(t, nil)
	inside := writeManagedImage(t, images, "inside.png")
	outside := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outside, []byte("secret"), secureFileMode); err != nil {
		t.Fatal(err)
	}
	missing := filepath.Join(images, "gone.png")

	results, err := svc.MoveImagesToTrash([]string{inside, outside, missing, "   ", ""})
	if err != nil {
		t.Fatal(err)
	}
	// 空字符串被跳过，剩下三个各有一行结果。
	if len(results) != 3 {
		t.Fatalf("got %d results, want 3: %+v", len(results), results)
	}
	if !results[0].OK || results[0].Path != inside {
		t.Fatalf("managed file should succeed: %+v", results[0])
	}
	if results[1].OK || results[1].Error == "" {
		t.Fatalf("outside file must be refused: %+v", results[1])
	}
	if !strings.Contains(results[1].Error, "托管目录") {
		t.Fatalf("refusal should say why: %q", results[1].Error)
	}
	if results[2].OK || results[2].Error == "" {
		t.Fatalf("missing file must be refused: %+v", results[2])
	}
	// 只有托管目录里那一个真的走到了回收站。
	if len(*calls) != 1 {
		t.Fatalf("trash was called %d times, want 1: %v", len(*calls), *calls)
	}
	// 被拒的文件还在原地。
	if _, err := os.Stat(outside); err != nil {
		t.Fatalf("refused file should be untouched: %v", err)
	}
}

func TestMoveImagesToTrashReportsEachFailure(t *testing.T) {
	svc, images := managedTrashService(t)
	calls := fakeTrash(t, map[string]error{"locked.png": errors.New("文件正被占用")})
	ok := writeManagedImage(t, images, "ok.png")
	locked := writeManagedImage(t, images, "locked.png")
	alsoOK := writeManagedImage(t, images, "also-ok.png")

	results, err := svc.MoveImagesToTrash([]string{ok, locked, alsoOK})
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 3 {
		t.Fatalf("got %d results, want 3", len(results))
	}
	if !results[0].OK || results[2].OK != true {
		t.Fatalf("the other files should still be trashed: %+v", results)
	}
	// 一个失败不影响别的，原因照原样报出来。
	if results[1].OK || results[1].Error != "文件正被占用" {
		t.Fatalf("failure not reported per path: %+v", results[1])
	}
	if len(*calls) != 3 {
		t.Fatalf("trash called %d times, want 3", len(*calls))
	}
}

func TestMoveImagesToTrashHandlesDuplicatesAndCaps(t *testing.T) {
	svc, images := managedTrashService(t)
	calls := fakeTrash(t, nil)
	path := writeManagedImage(t, images, "dup.png")

	results, err := svc.MoveImagesToTrash([]string{path, path})
	if err != nil {
		t.Fatal(err)
	}
	// 同一个文件在一批里出现两次：只处理一次，第二次也算成功，不报成失败。
	if len(results) != 2 || !results[0].OK || !results[1].OK {
		t.Fatalf("duplicates should both report success: %+v", results)
	}
	if len(*calls) != 1 {
		t.Fatalf("duplicate was trashed %d times, want 1", len(*calls))
	}

	// 超过一批的上限直接整体拒绝。
	tooMany := make([]string, maxTrashBatch+1)
	for i := range tooMany {
		tooMany[i] = path
	}
	if _, err := svc.MoveImagesToTrash(tooMany); err == nil {
		t.Fatal("expected an oversized batch to be refused")
	}
}

func TestMoveImagesToTrashWithNothingToDo(t *testing.T) {
	svc, _ := managedTrashService(t)
	calls := fakeTrash(t, nil)
	results, err := svc.MoveImagesToTrash(nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 0 {
		t.Fatalf("got %d results, want none", len(results))
	}
	if len(*calls) != 0 {
		t.Fatalf("trash should not be called")
	}
}
