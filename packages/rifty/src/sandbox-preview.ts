import {
  type SerializedRequest,
  type SerializedResponse,
  setupPreviewBridge,
} from '@riftydev/service-worker';

export function previewUrl(port: number): string {
  return `/preview/${port}/`;
}

export async function mountToolchainPreview(port: number, ownerToken: string): Promise<() => void> {
  const [{ bridgeCrossRealmPreview }, { registerPort, unregisterPort }] = await Promise.all([
    import('@riftydev/net/preview'),
    import('@riftydev/net/registry'),
  ]);
  const bridge = bridgeCrossRealmPreview(port);
  registerPort(port, bridge);
  const tearSw = setupPreviewBridge(
    async (request: SerializedRequest): Promise<SerializedResponse> => {
      const response = await bridge.dispatchStruct({
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: request.body ?? null,
      });
      return {
        status: response.status,
        statusText: response.statusText,
        headers: Object.fromEntries(response.headers),
        body: response.body,
      };
    },
    { ownerToken, ports: [port] },
  );
  return (): void => {
    tearSw();
    unregisterPort(port);
    bridge.dispose();
  };
}
