//go:build darwin

package backend

func platformInstallAppUpdatePackage(*appUpdateOffer, string) error {
	return errAppUpdateUnsupported
}
