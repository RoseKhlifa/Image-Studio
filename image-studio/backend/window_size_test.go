package backend

import "testing"

func TestFitStartupWindow(t *testing.T) {
	requested := WindowSize{Width: 1440, Height: 980, MinWidth: 1100, MinHeight: 780}
	cases := []struct {
		name                  string
		workWidth, workHeight int
		want                  WindowSize
	}{
		{
			name:      "unknown work area keeps the requested size",
			workWidth: 0, workHeight: 0,
			want: requested,
		},
		{
			name:      "large screen keeps the requested size",
			workWidth: 2560, workHeight: 1392,
			want: requested,
		},
		{
			// 2160x1440 at 150%: 1440x960 DIP, about 912 DIP above the taskbar.
			name:      "2160x1440 at 150 percent shrinks the height",
			workWidth: 1440, workHeight: 912,
			want: WindowSize{Width: 1392, Height: 864, MinWidth: 1100, MinHeight: 780},
		},
		{
			// 1366x768 at 100%: 728 DIP above the taskbar, below MinHeight.
			name:      "small laptop screen also lowers the minimum size",
			workWidth: 1366, workHeight: 728,
			want: WindowSize{Width: 1318, Height: 680, MinWidth: 1100, MinHeight: 680},
		},
		{
			name:      "tiny work area keeps 90 percent instead of a fixed margin",
			workWidth: 400, workHeight: 300,
			want: WindowSize{Width: 360, Height: 270, MinWidth: 360, MinHeight: 270},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := fitStartupWindow(requested, tc.workWidth, tc.workHeight)
			if got != tc.want {
				t.Fatalf("fitStartupWindow(%d, %d) = %+v, want %+v", tc.workWidth, tc.workHeight, got, tc.want)
			}
		})
	}
}
