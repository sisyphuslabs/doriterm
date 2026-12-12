export type MachineRow = {
  readonly id: string;
  readonly kind: "enrolled";
  readonly alias: string;
  readonly os: string;
  readonly arch: string;
  readonly tags: readonly string[];
  readonly state: "online" | "offline";
  readonly connection: "direct" | "relay" | "ssh" | "none";
  readonly transport: "hc";
  readonly routes: readonly {
    readonly kind: "direct";
    readonly machineId: string;
    readonly online: boolean;
    readonly capabilities: readonly string[];
  }[];
  readonly protocolFeatures: readonly string[];
  readonly build: { readonly version: string };
  readonly host?: { readonly load1: number; readonly cores: number };
  readonly hcName: string;
};
