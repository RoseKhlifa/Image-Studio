//go:build !windows && !darwin && !linux

package backend

func platformInstallAppUpdatePackage(*appUpdateOffer, string) error {
	return errAppUpdateUnsupported
}
