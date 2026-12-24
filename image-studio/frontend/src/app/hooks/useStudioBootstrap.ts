import { useEffect, useState } from "react";
import { useStudioStore } from "../../state/studioStore";

export function useStudioBootstrap(onFailure?: (failed: boolean) => void): boolean {
  const bootstrap = useStudioStore((state) => state.bootstrap);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let mounted = true;
    setReady(false);
    onFailure?.(false);
    bootstrap().then(
      () => { if (mounted) setReady(true); },
      () => { if (mounted) onFailure?.(true); },
    );
    return () => { mounted = false; };
  }, [bootstrap, onFailure]);
  return ready;
}
