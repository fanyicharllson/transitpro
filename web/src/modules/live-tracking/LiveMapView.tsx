import { useEffect } from 'react';
import { CircleMarker, MapContainer, TileLayer, Tooltip, ZoomControl, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { position, token, type LiveItem } from './live-ui';

const CAMEROON: [number, number] = [4.6, 11];

// The map: OpenStreetMap tiles, one dot per bus (blue) or courier (amber). The selected one is bigger.
export function LiveMapView({ items, selected, onSelect, updated }: Readonly<{
  items: LiveItem[];
  selected?: string;
  onSelect: (key: string) => void;
  updated: string;
}>) {
  const placed = items.flatMap((item) => {
    const at = position(item);
    return at ? [{ item, at }] : [];
  });
  const colors = { bus: token('--color-primary'), courier: token('--color-warning'), ring: token('--color-surface') };
  return (
    <div className="relative isolate h-full min-h-[420px] overflow-hidden rounded-[22px] bg-map">
      <MapContainer center={CAMEROON} zoom={6} scrollWheelZoom zoomControl={false} className="h-full min-h-[420px] w-full">
        <ZoomControl position="bottomright" />
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {placed.map(({ item, at }) => {
          const isSelected = item.key === selected;
          return (
            <CircleMarker
              key={item.key}
              center={at}
              radius={isSelected ? 11 : 8}
              pathOptions={{ color: colors.ring, weight: 3, fillColor: colors[item.kind], fillOpacity: 1 }}
              eventHandlers={{ click: () => onSelect(item.key) }}
            >
              <Tooltip direction="top" offset={[0, -8]} permanent={isSelected}>
                {item.kind === 'bus' ? `${item.bus.busPlate} · ${item.bus.from} → ${item.bus.to}` : `${item.courier.name} · courier`}
              </Tooltip>
            </CircleMarker>
          );
        })}
        <FitView points={placed.map((p) => p.at)} focus={placed.find((p) => p.item.key === selected)?.at} />
      </MapContainer>
      <span className="pointer-events-none absolute left-3 top-3 z-[500] flex items-center gap-2 rounded-full bg-surface px-3 py-1.5 text-xs font-bold text-ink shadow">
        <span className="h-2 w-2 rounded-full bg-success" /> Live · {updated}
      </span>
      {placed.length === 0 && (
        <span className="absolute inset-x-6 bottom-6 z-[500] rounded-[14px] bg-surface px-3 py-2.5 text-center text-[13px] text-muted shadow">
          No position yet: buses appear when their driver starts the trip in the staff app.
        </span>
      )}
    </div>
  );
}

// Show every dot at first; then follow the one selected in the list
function FitView({ points, focus }: Readonly<{ points: [number, number][]; focus?: [number, number] }>) {
  const map = useMap();
  const first = points.length > 0;
  useEffect(() => {
    if (focus) map.setView(focus, Math.max(map.getZoom(), 12));
  }, [focus?.[0], focus?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (first && !focus) map.fitBounds(points, { padding: [40, 40], maxZoom: 13 });
  }, [first]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
