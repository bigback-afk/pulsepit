type PulsepitEip1193Provider = { request: (args: { method: string; params?: unknown[] }) => Promise<any> };
interface Window {
  ethereum?: PulsepitEip1193Provider;
  solana?: {
    isPhantom?: boolean;
    connect: () => Promise<{ publicKey: { toString: () => string } }>;
    signAndSendTransaction: (transaction: unknown) => Promise<{ signature: string }>;
    signTransaction: (transaction: unknown) => Promise<{ serialize: () => Uint8Array }>;
  };
}
