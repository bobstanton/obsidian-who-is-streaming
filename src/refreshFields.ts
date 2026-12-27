import { Show } from "streaming-availability";
import { WhoIsStreamingSettings } from "./settings";
import { JellyfinAvailability } from "./JellyfinApiService";
import { JELLYFIN_AVAILABILITY_FIELD, JELLYFIN_LINKS_FIELD, STREAMING_LINKS_FIELD, getFieldSource } from "./fields";
interface StreamingService {
  service: { id: string };
  type: string;
  expiresOn?: number;
  addon?: { name?: string; id?: string };
  link?: string;
}

export interface RefreshField {
  name: string;
  value: unknown;
}

function formatTemplateValue(value: unknown): string {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return "";
}

export function offerOrder(settings: WhoIsStreamingSettings) {
  return [
    "subscription",
    ...(settings.includeFree ? ["free", "ads"] : []),
    "addon",
    ...(settings.includeRentals ? ["rent"] : []),
    ...(settings.includePurchases ? ["buy"] : []),
  ];
}

export function eligibleOffers(settings: WhoIsStreamingSettings, show: Pick<Show, "streamingOptions">) {
  const order = offerOrder(settings);

  return (show.streamingOptions?.[settings.country] ?? [])
    .filter(service => !service.addon?.id?.startsWith("tvs.sbd") && order.includes(service.type))
    .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
}

export function buildStreamingServiceFields(settings: WhoIsStreamingSettings, show: Show): RefreshField[] {
  const showsStreamingServices = eligibleOffers(settings, show);
  const withLinks = getFieldSource(settings, STREAMING_LINKS_FIELD) === "streaming";

  return Object.values(settings.streamingServicesToSync).flatMap((streamingServiceToSync) => {
    const streamingServiceName = formatTemplateValue(streamingServiceToSync.name);

    if (streamingServiceName.length === 0) {
      return [];
    }

    const matchedService = showsStreamingServices.find((showsService) => showsService.service.id === streamingServiceToSync.id);
    const fields: RefreshField[] = [
      {
        name: streamingServiceName,
        value: describeStreamingService(matchedService),
      },
    ];

    const streamingLink = formatTemplateValue(matchedService?.link);

    if (withLinks && streamingLink.length > 0) {
      fields.push({
        name: `${streamingServiceName} link`,
        value: streamingLink,
      });
    }

    return fields;
  });
}

function describeStreamingService(service: StreamingService | undefined): string {
  if (!service) {
    return "Not available";
  }

  if (service.type === "ads") return "Free with ads";
  if (service.type === "free") return "Free";
  if (service.type === "rent") return "Rent";
  if (service.type === "buy") return "Buy";

  if (service.type === "subscription") {
    return service.expiresOn ? `Available until ${new Date(service.expiresOn * 1000).toLocaleDateString()}` : "Available";
  }

  if (service.type === "addon") {
    return service.addon?.name ? `Available with ${service.addon.name}` : "Available with addon";
  }

  return "Not available";
}

export function buildJellyfinFields(settings: WhoIsStreamingSettings, jellyfinAvailability: JellyfinAvailability[]): RefreshField[] {
  if (getFieldSource(settings, JELLYFIN_AVAILABILITY_FIELD) !== "jellyfin") return [];
  const withLinks = getFieldSource(settings, JELLYFIN_LINKS_FIELD) === "jellyfin";

  return jellyfinAvailability.flatMap((availability) => {
    const instanceName = formatTemplateValue(availability.instanceName);

    if (instanceName.length === 0) {
      return [];
    }

    const fields: RefreshField[] = [
      {
        name: instanceName,
        value: availability.available ? "Available" : "Not available",
      },
    ];

    if (withLinks && availability.available && availability.itemId) {
      const itemId = formatTemplateValue(availability.itemId);
      const instance = settings.jellyfinInstances.find((item) => item.name === instanceName);

      if (instance) {
        const baseUrl = instance.url.replace(/\/+$/, "");

        fields.push({
          name: `${instanceName} link`,
          value: `${baseUrl}/web/index.html#!/details?id=${itemId}`,
        });
      }
    }

    return fields;
  });
}
