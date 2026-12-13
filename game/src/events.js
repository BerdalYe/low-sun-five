// Low Sun: the week's event. Each week (Monday to Sunday, UTC) has a theme that sets the daily challenge's conditions,
// the same for everyone: thick fog, a night run, a storm on wet roads… Free play keeps the player's own time and weather.
// The themes come round in turn; the week number decides, so every device agrees without asking a server.

export const EVENTS = [
  { id: 'fog', title: 'Fog week', text: 'This week the daily challenge runs in thick fog.', weather: 'fog', time: null },
  { id: 'night', title: 'Night week', text: 'This week the daily challenge runs at night, under the street lamps.', weather: 'clear', time: 'night' },
  { id: 'storm', title: 'Storm week', text: 'This week the daily challenge runs in a storm: wet roads, less grip.', weather: 'storm', time: null },
  { id: 'dawn', title: 'Dawn week', text: 'This week the daily challenge runs at dawn, before the city wakes up.', weather: 'clear', time: 'dawn' },
  { id: 'golden', title: 'Golden hour week', text: 'This week the daily challenge runs at sunset, in the low sun.', weather: 'clear', time: 'sunset' },
];

// the week's number since 1970 (weeks start on Monday: 1 January 1970 was a Thursday)
const weekOf = (t) => Math.floor((Math.floor(t / 86400000) + 3) / 7);

export function eventOfWeek(t = Date.now()) {
  const w = weekOf(t), n = EVENTS.length;
  return { ...EVENTS[((w % n) + n) % n], week: w };
}
