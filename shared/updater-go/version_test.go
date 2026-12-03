package updater

import "testing"

func TestParseVersion(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"1.4.0", "1.4.0"},
		{"v1.4.0", "1.4.0"},
		{" V2.0.10 ", "2.0.10"},
		{"1.4.0-beta.1", "1.4.0-beta.1"},
		{"1.3.4-ci.30.1+0f9cea06197e", "1.3.4-ci.30.1+0f9cea06197e"},
	}
	for _, tc := range cases {
		v, err := ParseVersion(tc.in)
		if err != nil {
			t.Fatalf("ParseVersion(%q): %v", tc.in, err)
		}
		if v.String() != tc.want {
			t.Fatalf("ParseVersion(%q) = %q, want %q", tc.in, v.String(), tc.want)
		}
	}
	for _, bad := range []string{"", "1.4", "1.4.0.1", "1.x.0", "1.4.0-", "1.4.0+", "1.4.0-a..b", "1.4.0-a_b", "-1.4.0"} {
		if _, err := ParseVersion(bad); err == nil {
			t.Fatalf("ParseVersion(%q) succeeded, want error", bad)
		}
	}
}

func TestVersionCompare(t *testing.T) {
	ordered := []string{
		"1.0.0-alpha",
		"1.0.0-alpha.1",
		"1.0.0-alpha.beta",
		"1.0.0-beta",
		"1.0.0-beta.2",
		"1.0.0-beta.11",
		"1.0.0-rc.1",
		"1.0.0",
		"1.0.1",
		"1.2.0",
		"1.10.0",
		"2.0.0",
	}
	for i := range ordered {
		for j := range ordered {
			a, b := MustParseVersion(ordered[i]), MustParseVersion(ordered[j])
			want := compareInt(i, j)
			if got := a.Compare(b); got != want {
				t.Fatalf("Compare(%s, %s) = %d, want %d", ordered[i], ordered[j], got, want)
			}
		}
	}
	if MustParseVersion("1.4.0+aaa").Compare(MustParseVersion("1.4.0+bbb")) != 0 {
		t.Fatal("build metadata must not affect precedence")
	}
}
