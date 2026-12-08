package updater

import (
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func githubRelease(tag, name string) GitHubRelease {
	return GitHubRelease{
		TagName:     tag,
		Name:        name,
		Body:        "## 更新内容\r\n\r\n- " + tag + "\r\n",
		PublishedAt: "2026-12-08T10:56:12+08:00",
		HTMLURL:     "https://github.com/RoseKhlifa/Image-Studio/releases/tag/" + tag,
	}
}

func testChangelog() *Changelog {
	c, err := BuildChangelog([]GitHubRelease{
		githubRelease("v1.9.0", "v1.9.0 — 快捷操作"),
		githubRelease("v1.9.1", "v1.9.1 — 一键清空提示词"),
		githubRelease("v1.8.1", "v1.8.1"),
	}, ChannelStable)
	if err != nil {
		panic(err)
	}
	return c
}

func TestBuildChangelogKeepsOnlyPlainReleases(t *testing.T) {
	draft := githubRelease("v2.0.0", "draft")
	draft.Draft = true
	beta := githubRelease("v2.1.0", "beta")
	beta.Prerelease = true
	releases := []GitHubRelease{
		draft,
		beta,
		githubRelease("v1.9.1-rc.1", "rc"),
		githubRelease("v1.9.1+build", "build metadata"),
		githubRelease("V1.7.0", "capital V"),
		// A few early releases were tagged without the "v"; they still count.
		githubRelease("1.1.6", "1.1.6"),
		githubRelease("nightly", "not a version"),
		githubRelease("v1.09.0", "zero padded"),
		githubRelease("v1.8.1", "v1.8.1"),
		githubRelease("v1.9.1", "v1.9.1 — 一键清空提示词"),
		githubRelease("v1.9.0", "v1.9.0"),
		githubRelease("v1.9.1", "duplicate"),
		githubRelease("v1.10.0", "v1.10.0"),
	}
	c, err := BuildChangelog(releases, ChannelStable)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, release := range c.Releases {
		got = append(got, release.Version)
	}
	// Newest first, semantic order (1.10.0 above 1.9.1), duplicates dropped.
	if want := "1.10.0 1.9.1 1.9.0 1.8.1 1.1.6"; strings.Join(got, " ") != want {
		t.Fatalf("releases = %v, want %s", got, want)
	}
	if early := c.Releases[len(c.Releases)-1]; early.Tag != "1.1.6" || !strings.HasSuffix(early.ReleasePage, "/tag/1.1.6") {
		t.Fatalf("a tag without the v must be kept as it is: %+v", early)
	}
	newest := c.Newest()
	if newest.Tag != "v1.10.0" || newest.Title != "v1.10.0" {
		t.Fatalf("newest release = %+v", newest)
	}
	for _, release := range c.Releases {
		if release.Version == "1.9.1" && release.Title != "v1.9.1 — 一键清空提示词" {
			t.Fatalf("the first release of a version wins: %+v", release)
		}
	}
	if newest.Notes != "## 更新内容\n\n- v1.10.0" {
		t.Fatalf("notes must be LF and trimmed: %q", newest.Notes)
	}
	if newest.PubDate != "2026-12-08T02:56:12Z" {
		t.Fatalf("pubDate must be normalised to UTC: %q", newest.PubDate)
	}
	if c.Schema != SchemaVersion || c.Product != Product || c.Channel != ChannelStable {
		t.Fatalf("changelog header = %+v", c)
	}
}

func TestBuildChangelogRejectsEmptyAndFixesURLs(t *testing.T) {
	if _, err := BuildChangelog(nil, ChannelStable); err == nil {
		t.Fatal("a changelog without releases must be an error")
	}
	nightly := githubRelease("nightly", "x")
	if _, err := BuildChangelog([]GitHubRelease{nightly}, ChannelStable); err == nil {
		t.Fatal("only vX.Y.Z releases count")
	}
	release := githubRelease("v1.9.1", "v1.9.1")
	release.HTMLURL = "javascript:alert(1)"
	release.PublishedAt = "yesterday"
	c, err := BuildChangelog([]GitHubRelease{release}, "")
	if err != nil {
		t.Fatal(err)
	}
	if c.Channel != ChannelStable {
		t.Fatalf("an empty channel must default to stable, got %q", c.Channel)
	}
	if got := c.Releases[0].ReleasePage; got != GitHubReleasesPage+"/tag/v1.9.1" {
		t.Fatalf("a bad html_url must fall back to the tag page, got %q", got)
	}
	if c.Releases[0].PubDate != "" {
		t.Fatalf("an unreadable published_at must be empty, got %q", c.Releases[0].PubDate)
	}
}

func TestBuildChangelogSkipsHugeNotesAndCapsTheFile(t *testing.T) {
	huge := githubRelease("v1.9.1", "huge")
	huge.Body = strings.Repeat("x", maxNotesBytes+1)
	if _, err := BuildChangelog([]GitHubRelease{huge}, ChannelStable); err == nil {
		t.Fatal("a release with oversized notes must be skipped")
	}

	// 20 releases of 200 KiB each are far above the 2 MiB cap.
	var releases []GitHubRelease
	for i := 0; i < 20; i++ {
		release := githubRelease("v1."+string(rune('0'+i%10))+"."+string(rune('0'+i/10)), "big")
		release.Body = strings.Repeat("y", 200<<10)
		releases = append(releases, release)
	}
	c, err := BuildChangelog(releases, ChannelStable)
	if err != nil {
		t.Fatal(err)
	}
	data, err := c.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	if len(data) > maxBuiltChangelogBytes {
		t.Fatalf("the builder must stay below %d bytes, got %d", maxBuiltChangelogBytes, len(data))
	}
	if len(c.Releases) == 0 || len(c.Releases) == len(releases) {
		t.Fatalf("the oldest releases must be dropped, kept %d of %d", len(c.Releases), len(releases))
	}
	if c.Releases[0].Version != "1.9.1" {
		t.Fatalf("the newest release must survive, got %q", c.Releases[0].Version)
	}
}

func TestChangelogRoundTripAndUnknownFields(t *testing.T) {
	data, err := testChangelog().Marshal()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(string(data), "}\n") {
		t.Fatal("the changelog must end with a newline")
	}
	c, err := ParseChangelog(data, ChannelStable)
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Releases) != 3 || c.Releases[0].Version != "1.9.1" {
		t.Fatalf("round trip lost releases: %+v", c.Releases)
	}
	extended := strings.Replace(string(data), `"schema": 1,`, `"schema": 1, "futureField": {"x": 1},`, 1)
	if _, err := ParseChangelog([]byte(extended), ChannelStable); err != nil {
		t.Fatalf("old clients must ignore new optional fields: %v", err)
	}
}

func TestParseChangelogRejectsTheWholeFile(t *testing.T) {
	cases := map[string]func(c *Changelog){
		"schema":  func(c *Changelog) { c.Schema = 2 },
		"product": func(c *Changelog) { c.Product = "other" },
		"channel": func(c *Changelog) { c.Channel = "beta" },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			c := testChangelog()
			mutate(c)
			data, err := json.Marshal(c)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := ParseChangelog(data, ChannelStable); err == nil {
				t.Fatalf("ParseChangelog accepted a changelog with a bad %s", name)
			}
		})
	}
	if _, err := ParseChangelog([]byte("{"), ChannelStable); err == nil {
		t.Fatal("broken JSON must be an error")
	}
	if _, err := ParseChangelog(make([]byte, MaxChangelogBytes+1), ChannelStable); err == nil {
		t.Fatal("an oversized changelog must be an error")
	}
	// Any channel is accepted when the caller does not ask for one.
	c := testChangelog()
	c.Channel = "beta"
	data, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseChangelog(data, ""); err != nil {
		t.Fatalf("an empty channel must accept any channel: %v", err)
	}
}

func TestParseChangelogDropsOnlyBadReleases(t *testing.T) {
	good := ChangelogRelease{
		Version:     "1.9.1",
		Tag:         "v1.9.1",
		Title:       "v1.9.1",
		PubDate:     "2026-12-08T02:56:12Z",
		Notes:       "notes",
		ReleasePage: GitHubReleasesPage + "/tag/v1.9.1",
	}
	with := func(mutate func(r *ChangelogRelease)) ChangelogRelease {
		r := good
		r.Version, r.Tag, r.Title = "1.8.1", "v1.8.1", "v1.8.1"
		mutate(&r)
		return r
	}
	c := &Changelog{
		Schema:  SchemaVersion,
		Product: Product,
		Channel: ChannelStable,
		Releases: []ChangelogRelease{
			with(func(r *ChangelogRelease) { r.Version = "1.8" }),
			with(func(r *ChangelogRelease) { r.Version, r.Tag = "v1.8.1", "vv1.8.1" }),
			with(func(r *ChangelogRelease) { r.Tag = "v1.8.2" }),
			with(func(r *ChangelogRelease) { r.Notes = strings.Repeat("x", maxNotesBytes+1) }),
			good,
			// Repaired instead of dropped.
			with(func(r *ChangelogRelease) { r.PubDate = "yesterday" }),
			// A duplicate version keeps the first one.
			with(func(r *ChangelogRelease) { r.Title = "late duplicate" }),
			with(func(r *ChangelogRelease) {
				r.Version, r.Tag, r.ReleasePage = "1.7.0", "v1.7.0", "http://evil.example.com/x"
			}),
			// An early tag written without the "v".
			with(func(r *ChangelogRelease) { r.Version, r.Tag = "1.1.6", "1.1.6" }),
		},
	}
	data, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := ParseChangelog(data, ChannelStable)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, release := range parsed.Releases {
		got = append(got, release.Version)
	}
	if want := "1.9.1 1.8.1 1.7.0 1.1.6"; strings.Join(got, " ") != want {
		t.Fatalf("kept %v, want %s", got, want)
	}
	if parsed.Releases[1].PubDate != "" || parsed.Releases[1].Title != "v1.8.1" {
		t.Fatalf("the repaired release must keep its title and lose the date: %+v", parsed.Releases[1])
	}
	if parsed.Releases[2].ReleasePage != GitHubReleasesPage {
		t.Fatalf("a plain http page must fall back to the releases page: %q", parsed.Releases[2].ReleasePage)
	}

	onlyBad := &Changelog{Schema: SchemaVersion, Product: Product, Channel: ChannelStable, Releases: []ChangelogRelease{
		with(func(r *ChangelogRelease) { r.Version = "nope" }),
	}}
	data, err = json.Marshal(onlyBad)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseChangelog(data, ChannelStable); err == nil {
		t.Fatal("a changelog without a usable release must be an error")
	}
}

func TestDefaultChangelogSources(t *testing.T) {
	sources := DefaultChangelogSources(ChannelStable)
	if len(sources) != 2 {
		t.Fatalf("want R2 and GitHub sources, got %d", len(sources))
	}
	if sources[0].ManifestURL != "https://update.imagestudio.ink/image-studio/stable/changelog.json" {
		t.Fatalf("unexpected R2 changelog URL %q", sources[0].ManifestURL)
	}
	if sources[0].SignatureURL != sources[0].ManifestURL+".sig" {
		t.Fatalf("unexpected R2 signature URL %q", sources[0].SignatureURL)
	}
	if sources[1].ManifestURL != "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/update-changelog.json" {
		t.Fatalf("unexpected GitHub changelog URL %q", sources[1].ManifestURL)
	}
	if sources[1].SignatureURL != sources[1].ManifestURL+".sig" {
		t.Fatalf("unexpected GitHub signature URL %q", sources[1].SignatureURL)
	}
}

func signedChangelog(t *testing.T, key *ecdsa.PrivateKey, mutate func(*Changelog)) ([]byte, []byte) {
	t.Helper()
	c := testChangelog()
	if mutate != nil {
		mutate(c)
	}
	data, err := c.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	sig, err := SignManifest(data, key)
	if err != nil {
		t.Fatal(err)
	}
	return data, sig
}

func changelogSource(name, base string) Source {
	return Source{Name: name, ManifestURL: base + "/changelog.json", SignatureURL: base + "/changelog.json.sig"}
}

func TestFetchChangelogUsesFirstValidSource(t *testing.T) {
	key := newTestKey(t)
	data, sig := signedChangelog(t, key, nil)
	primary := &manifestServer{manifest: data, sig: sig}
	fallback := &manifestServer{manifest: data, sig: sig}
	p := httptest.NewServer(primary.handler())
	defer p.Close()
	f := httptest.NewServer(fallback.handler())
	defer f.Close()

	fetcher := &Fetcher{Keys: []*ecdsa.PublicKey{&key.PublicKey}, Channel: ChannelStable, UserAgent: "ImageStudio/1.9.1"}
	c, err := fetcher.FetchChangelog(context.Background(), []Source{changelogSource("r2", p.URL), changelogSource("github", f.URL)})
	if err != nil {
		t.Fatal(err)
	}
	if c.Newest().Version != "1.9.1" || len(c.Releases) != 3 {
		t.Fatalf("unexpected changelog: %+v", c.Releases)
	}
	if fallback.hits != 0 {
		t.Fatal("fallback must not be contacted when the primary works")
	}
}

func TestFetchChangelogFallsBack(t *testing.T) {
	key := newTestKey(t)
	attacker := newTestKey(t)
	data, sig := signedChangelog(t, key, nil)
	forged, forgedSig := signedChangelog(t, attacker, func(c *Changelog) {
		c.Releases[0].Notes = "run this installer"
	})

	cases := map[string]*manifestServer{
		"404":          {status: http.StatusNotFound},
		"forged":       {manifest: forged, sig: forgedSig},
		"mismatch sig": {manifest: forged, sig: sig},
		"truncated":    {manifest: data[:len(data)/2], sig: sig},
		// Signed by the right key, but for another channel.
		"wrong channel": nil,
	}
	for name, broken := range cases {
		t.Run(name, func(t *testing.T) {
			if broken == nil {
				wrong, wrongSig := signedChangelog(t, key, func(c *Changelog) { c.Channel = "beta" })
				broken = &manifestServer{manifest: wrong, sig: wrongSig}
			}
			p := httptest.NewServer(broken.handler())
			defer p.Close()
			good := httptest.NewServer((&manifestServer{manifest: data, sig: sig}).handler())
			defer good.Close()
			fetcher := &Fetcher{Keys: []*ecdsa.PublicKey{&key.PublicKey}, Channel: ChannelStable}
			c, err := fetcher.FetchChangelog(context.Background(), []Source{changelogSource("r2", p.URL), changelogSource("github", good.URL)})
			if err != nil {
				t.Fatal(err)
			}
			if c.Newest().Notes == "run this installer" {
				t.Fatal("an unverified changelog must never be used")
			}
			if c.Newest().Version != "1.9.1" {
				t.Fatalf("want the github fallback, got %q", c.Newest().Version)
			}
		})
	}
}

func TestFetchChangelogAllSourcesFail(t *testing.T) {
	key := newTestKey(t)
	fetcher := &Fetcher{Keys: []*ecdsa.PublicKey{&key.PublicKey}, Channel: ChannelStable}
	if _, err := fetcher.FetchChangelog(context.Background(), nil); err == nil {
		t.Fatal("want an error without sources")
	}
	bad := httptest.NewServer((&manifestServer{status: http.StatusBadGateway}).handler())
	defer bad.Close()
	_, err := fetcher.FetchChangelog(context.Background(), []Source{changelogSource("a", bad.URL), changelogSource("b", bad.URL)})
	if err == nil || !strings.Contains(err.Error(), "a: ") || !strings.Contains(err.Error(), "b: ") {
		t.Fatalf("the error must name every source, got %v", err)
	}
	huge := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write(make([]byte, MaxChangelogBytes+10))
	}))
	defer huge.Close()
	if _, err := fetcher.FetchChangelog(context.Background(), []Source{changelogSource("huge", huge.URL)}); err == nil {
		t.Fatal("oversized changelogs must be rejected")
	}
}
