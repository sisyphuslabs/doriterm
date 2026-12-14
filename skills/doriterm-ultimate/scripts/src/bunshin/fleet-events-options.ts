import { BunshinError } from "./errors.ts";
// bunshin's events() options and their check, as machine-sdk fleet-events.ts:3-64 has them.

export type FleetEventTopic = "device" | "job" | "message";

export type FleetEventOptions = {
  readonly topics: readonly FleetEventTopic[];
  readonly machineIds?: readonly string[];
};

export type ParsedFleetEventOptions = {
  readonly topics: ReadonlySet<FleetEventTopic>;
  readonly machineIds: ReadonlySet<string> | undefined;
};

/** Invalid `events()` filter, refused before anything is read. */
export class FleetEventsError extends BunshinError {
  constructor(message: string) {
    super("usage", "fleet_events", message, {
      hint: 'pass { topics: ["device" | "job" | "message"], machineIds: [id, ...] }',
    });
    this.name = "FleetEventsError";
  }
}

const isTopic = (value: unknown): value is FleetEventTopic =>
  value === "device" || value === "job" || value === "message";

const ids = (value: unknown): readonly string[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value))
    throw new FleetEventsError("events machineIds must be an array of strings");
  const strings = value.filter((id): id is string => typeof id === "string");
  if (strings.length !== value.length) {
    throw new FleetEventsError("events machineIds must be an array of strings");
  }
  return strings;
};

export const parseFleetEventOptions = (options: unknown): ParsedFleetEventOptions => {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new FleetEventsError("events options must be an object");
  }
  const topics: unknown = Reflect.get(options, "topics");
  if (!Array.isArray(topics) || topics.length === 0) {
    throw new FleetEventsError(
      "events topics must be a non-empty array of device, job, or message",
    );
  }
  const checked = topics.map((topic: unknown) => {
    if (!isTopic(topic)) throw new FleetEventsError(`invalid_topic: ${String(topic)}`);
    return topic;
  });
  const machineIds = ids(Reflect.get(options, "machineIds"));
  return {
    topics: new Set(checked),
    machineIds: machineIds === undefined ? undefined : new Set(machineIds),
  };
};
