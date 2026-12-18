// Verified locality point: https://www.geonames.org/10726270/kamlehr.html
// Postal spelling and PIN: Himachal Pradesh Gazette, 20 October 2023 (Palampur).
export const BOOKING_VILLAGES = Object.freeze([{
  id: "hrg-village-kamlehar-palampur",
  shortName: "Kamlehar",
  aliases: ["Kamlehr", "कमलेहर"],
  address: "Kamlehar, Palampur, Kangra, Himachal Pradesh 176061",
  latitude: 32.11029,
  longitude: 76.58066,
  postcode: "176061",
  pinCode: "176061",
  village: "Kamlehar",
  city: "Palampur",
  district: "Kangra",
  state: "Himachal Pradesh",
  provider: "himrideg-village",
  type: "Village"
}]);

const normalized = (value) => String(value || "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const kmFrom = (place, point = {}) => {
  if (point.latitude == null || point.longitude == null || point.latitude === "" || point.longitude === "") return null;
  const lat = Number(point.latitude), lon = Number(point.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return 111.2 * Math.hypot(lat - place.latitude, (lon - place.longitude) * Math.cos(place.latitude * Math.PI / 180));
};
const names = (place) => [place.shortName, ...place.aliases].map(normalized);

export function bookingVillageMatches(query, bias) {
  const text = normalized(query);
  if (text.length < 2) return [];
  return BOOKING_VILLAGES.flatMap((place) => {
    const distanceKm = kmFrom(place, bias);
    const match = names(place).some((name) =>
      text === name || text === name + " 176061" ||
      (text.startsWith(name + " ") && /^(palampur|kangra|himachal pradesh)( |$)/.test(text.slice(name.length + 1))) ||
      (name.startsWith(text) && (distanceKm == null || distanceKm <= 35))
    );
    return match ? [{ ...place, ...(distanceKm == null ? {} : { distanceKm }) }] : [];
  });
}

export function withBookingVillages(results, matches, limit) {
  if (!matches.length) return results;
  const unique = results.filter((row) => !matches.some((place) =>
    names(place).includes(normalized(row.shortName)) && (kmFrom(place, row) ?? Infinity) <= 2
  ));
  return [...matches, ...unique].slice(0, Math.max(1, Number(limit) || 7));
}
