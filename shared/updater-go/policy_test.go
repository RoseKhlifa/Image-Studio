package updater

import "testing"

func TestEvaluate(t *testing.T) {
	installer := Target{Kind: KindWindowsInstaller, FileKey: FileWindowsInstaller}

	t.Run("newer version with installer", func(t *testing.T) {
		offer, err := Evaluate(testManifest(), CheckOptions{CurrentVersion: "1.3.6", Target: installer})
		if err != nil {
			t.Fatal(err)
		}
		if !offer.Available || !offer.AutoInstall || offer.FileKey != FileWindowsInstaller || offer.File.Size != 100 {
			t.Fatalf("unexpected offer: %+v", offer)
		}
	})

	t.Run("same or older version", func(t *testing.T) {
		for _, current := range []string{"1.4.0", "1.4.1", "2.0.0"} {
			offer, err := Evaluate(testManifest(), CheckOptions{CurrentVersion: current, Target: installer})
			if err != nil {
				t.Fatal(err)
			}
			if offer.Available {
				t.Fatalf("%s must not be offered 1.4.0", current)
			}
		}
	})

	t.Run("ci build of the same release", func(t *testing.T) {
		offer, err := Evaluate(testManifest(), CheckOptions{CurrentVersion: "1.4.0-ci.30.1+0f9cea06197e", Target: installer})
		if err != nil {
			t.Fatal(err)
		}
		if offer.Available {
			t.Fatal("CI builds of the same core version must not be prompted")
		}
		offer, err = Evaluate(testManifest(), CheckOptions{CurrentVersion: "1.3.6-ci.30.1+0f9cea06197e", Target: installer})
		if err != nil {
			t.Fatal(err)
		}
		if !offer.Available {
			t.Fatal("CI builds of an older core version should be offered the release")
		}
	})

	t.Run("staged rollout", func(t *testing.T) {
		m := testManifest()
		m.Rollout = intPtr(10)
		offer, _ := Evaluate(m, CheckOptions{CurrentVersion: "1.3.6", Target: installer, RolloutBucket: 50})
		if offer.Available || !offer.HeldByRollout {
			t.Fatalf("bucket 50 is outside a 10%% rollout: %+v", offer)
		}
		offer, _ = Evaluate(m, CheckOptions{CurrentVersion: "1.3.6", Target: installer, RolloutBucket: 9})
		if !offer.Available {
			t.Fatal("bucket 9 is inside a 10% rollout")
		}
		offer, _ = Evaluate(m, CheckOptions{CurrentVersion: "1.3.6", Target: installer, RolloutBucket: 50, Manual: true})
		if !offer.Available {
			t.Fatal("manual checks skip the rollout hold")
		}
		m.Rollout = intPtr(0)
		m.MinimumVersion = "1.4.0"
		offer, _ = Evaluate(m, CheckOptions{CurrentVersion: "1.3.6", Target: installer, RolloutBucket: 50})
		if !offer.Available || !offer.Required {
			t.Fatalf("required updates ignore the rollout: %+v", offer)
		}
	})

	t.Run("kill switch", func(t *testing.T) {
		for _, disabled := range [][]string{{"windows-installer"}, {"*"}} {
			m := testManifest()
			m.DisabledKinds = disabled
			offer, _ := Evaluate(m, CheckOptions{CurrentVersion: "1.3.6", Target: installer})
			if !offer.Available || offer.AutoInstall || offer.ManualReason == "" {
				t.Fatalf("disabled %v must fall back to manual download: %+v", disabled, offer)
			}
		}
		m := testManifest()
		m.DisabledKinds = []string{"macos"}
		offer, _ := Evaluate(m, CheckOptions{CurrentVersion: "1.3.6", Target: installer})
		if !offer.AutoInstall {
			t.Fatal("disabling macOS must not affect Windows")
		}
	})

	t.Run("manual install kinds", func(t *testing.T) {
		offer, _ := Evaluate(testManifest(), CheckOptions{CurrentVersion: "1.3.6", Target: Target{Kind: KindWindowsStore, Reason: "store"}})
		if !offer.Available || offer.AutoInstall || offer.ManualReason != "store" {
			t.Fatalf("MSIX installs update manually: %+v", offer)
		}
		offer, _ = Evaluate(testManifest(), CheckOptions{CurrentVersion: "1.3.6", Target: Target{Kind: KindLinux, FileKey: FileLinuxARM64}})
		if !offer.Available || offer.AutoInstall || offer.ManualReason == "" {
			t.Fatalf("missing platform file must fall back to manual: %+v", offer)
		}
	})

	t.Run("bad current version", func(t *testing.T) {
		if _, err := Evaluate(testManifest(), CheckOptions{CurrentVersion: "dev"}); err == nil {
			t.Fatal("want an error for an unparsable current version")
		}
	})
}

func TestRolloutBucket(t *testing.T) {
	counts := make([]int, 100)
	for i := 0; i < 20000; i++ {
		b := RolloutBucket(string(rune('a'+i%26))+string(rune(i)), "1.4.0")
		if b < 0 || b > 99 {
			t.Fatalf("bucket %d out of range", b)
		}
		counts[b]++
	}
	for b, c := range counts {
		if c == 0 {
			t.Fatalf("bucket %d never used", b)
		}
	}
	if RolloutBucket("id", "1.4.0") != RolloutBucket("id", "1.4.0") {
		t.Fatal("buckets must be stable")
	}
}
