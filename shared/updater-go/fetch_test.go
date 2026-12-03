package updater

import (
	"context"
	"crypto/ecdsa"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type manifestServer struct {
	manifest []byte
	sig      []byte
	status   int
	hits     int
}

func (s *manifestServer) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.hits++
		if s.status != 0 {
			w.WriteHeader(s.status)
			return
		}
		switch {
		case strings.HasSuffix(r.URL.Path, ".sig"):
			w.Write(s.sig)
		default:
			w.Write(s.manifest)
		}
	})
}

func sourceFor(name, base string) Source {
	return Source{Name: name, ManifestURL: base + "/manifest.json", SignatureURL: base + "/manifest.json.sig"}
}

func signedManifest(t *testing.T, key *ecdsa.PrivateKey, mutate func(*Manifest)) ([]byte, []byte) {
	t.Helper()
	m := testManifest()
	if mutate != nil {
		mutate(m)
	}
	data, err := m.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	sig, err := SignManifest(data, key)
	if err != nil {
		t.Fatal(err)
	}
	return data, sig
}

func TestFetcherUsesFirstValidSource(t *testing.T) {
	key := newTestKey(t)
	data, sig := signedManifest(t, key, nil)
	primary := &manifestServer{manifest: data, sig: sig}
	fallback := &manifestServer{manifest: data, sig: sig}
	p := httptest.NewServer(primary.handler())
	defer p.Close()
	f := httptest.NewServer(fallback.handler())
	defer f.Close()

	fetcher := &Fetcher{Keys: []*ecdsa.PublicKey{&key.PublicKey}, Channel: ChannelStable, UserAgent: "ImageStudio/1.3.6"}
	result, err := fetcher.Fetch(context.Background(), []Source{sourceFor("r2", p.URL), sourceFor("github", f.URL)})
	if err != nil {
		t.Fatal(err)
	}
	if result.Source.Name != "r2" || result.Manifest.Version != "1.4.0" {
		t.Fatalf("unexpected result: %+v", result.Source)
	}
	if fallback.hits != 0 {
		t.Fatal("fallback must not be contacted when the primary works")
	}
}

func TestFetcherFallsBack(t *testing.T) {
	key := newTestKey(t)
	attacker := newTestKey(t)
	data, sig := signedManifest(t, key, nil)
	forged, forgedSig := signedManifest(t, attacker, func(m *Manifest) { m.Version, m.Tag = "9.9.9", "v9.9.9" })

	cases := map[string]*manifestServer{
		"404":           {status: http.StatusNotFound},
		"forged":        {manifest: forged, sig: forgedSig},
		"mismatch sig":  {manifest: forged, sig: sig},
		"truncated":     {manifest: data[:len(data)/2], sig: sig},
		"wrong channel": nil,
	}
	for name, broken := range cases {
		t.Run(name, func(t *testing.T) {
			if broken == nil {
				wrong, wrongSig := signedManifest(t, key, func(m *Manifest) { m.Channel = "beta" })
				broken = &manifestServer{manifest: wrong, sig: wrongSig}
			}
			p := httptest.NewServer(broken.handler())
			defer p.Close()
			good := &manifestServer{manifest: data, sig: sig}
			f := httptest.NewServer(good.handler())
			defer f.Close()
			fetcher := &Fetcher{Keys: []*ecdsa.PublicKey{&key.PublicKey}, Channel: ChannelStable}
			result, err := fetcher.Fetch(context.Background(), []Source{sourceFor("r2", p.URL), sourceFor("github", f.URL)})
			if err != nil {
				t.Fatal(err)
			}
			if result.Source.Name != "github" || result.Manifest.Version != "1.4.0" {
				t.Fatalf("want the github fallback, got %s %s", result.Source.Name, result.Manifest.Version)
			}
		})
	}
}

func TestFetcherAllSourcesFail(t *testing.T) {
	key := newTestKey(t)
	bad := httptest.NewServer((&manifestServer{status: http.StatusBadGateway}).handler())
	defer bad.Close()
	fetcher := &Fetcher{Keys: []*ecdsa.PublicKey{&key.PublicKey}}
	if _, err := fetcher.Fetch(context.Background(), []Source{sourceFor("a", bad.URL), sourceFor("b", bad.URL)}); err == nil {
		t.Fatal("want an error when every source fails")
	}
	huge := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write(make([]byte, MaxManifestBytes+10))
	}))
	defer huge.Close()
	if _, err := fetcher.Fetch(context.Background(), []Source{sourceFor("huge", huge.URL)}); err == nil {
		t.Fatal("oversized manifests must be rejected")
	}
}

func TestDefaultSources(t *testing.T) {
	sources := DefaultSources(ChannelStable)
	if len(sources) != 2 {
		t.Fatalf("want R2 and GitHub sources, got %d", len(sources))
	}
	if sources[0].ManifestURL != "https://update.imagestudio.ink/image-studio/stable/manifest.json" {
		t.Fatalf("unexpected R2 manifest URL %q", sources[0].ManifestURL)
	}
	if sources[1].SignatureURL != "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/update-manifest.json.sig" {
		t.Fatalf("unexpected GitHub signature URL %q", sources[1].SignatureURL)
	}
}
