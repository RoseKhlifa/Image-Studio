//go:build linux

package backend

func platformInstallAppUpdatePackage(*appUpdateOffer, string) error {
	return errAppUpdateUnsupported
}
