// Verified locality point: https://www.geonames.org/10726270/kamlehr.html
// Postal spelling and PIN: Himachal Pradesh Gazette, 20 October 2023 (Palampur).
export const BOOKING_VILLAGES = Object.freeze([{
  id: "hrg-village-kamlehar-palampur",
  shortName: "Kamlehar",
  localityName: "Kamlehr",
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

// Google reverse geocoding confirms both the road and Kamlehr at this road point.
// Keep the village centre and the booking point on the road separate.
const KAMLEHAR_ROAD = Object.freeze({
  label: "Kamlehar, Kandwari–Saperu Road",
  latitude: 32.1105027,
  longitude: 76.5747654
});
const isKandwariSaperuRoad = (value) =>
  /\b(?:kandwari|kandbari) saperu road\b/.test(normalized(value));
const isKamleharRoadQuery = (text, place) => isKandwariSaperuRoad(text) &&
  names(place).some((name) => text.startsWith(name + " "));

// Local spellings and a verified school map point. These are search results,
// not permanent map labels and not a substitute for a device's GPS pin.
const KANDWARI_SEARCH = Object.freeze([
  { id: "hrg-gsss-kandwari", shortName: "GSSS Kandwari",
    aliases: ["GSSS Kandbari", "Govt Senior Secondary School Kandwari", "Govt Senior Secondary School Kandbari",
      "Government Senior Secondary School Kandwari", "Government Senior Secondary School Kandbari"],
    address: "GSSS Kandwari, Dramman–Kandbari–Saperu Road, Palampur, Himachal Pradesh 176061",
    latitude: 32.1135388, longitude: 76.575793, type: "School" },
  { id: "hrg-rachhiara", shortName: "Rachhiara",
    aliases: ["Rachhiyara", "Rachiara", "Richhiara", "रछिआड़ा"],
    address: "Rachhiara, Palampur, Kangra, Himachal Pradesh 176061",
    latitude: 32.1203767, longitude: 76.5748309, type: "Village" },
  { id: "hrg-kandwari", shortName: "Kandwari (Kandbari)",
    aliases: ["Kandwari", "Kandbari", "Kand Bari", "Kandwari Kandbari", "कंडवाड़ी", "कंडबाड़ी"],
    address: "Kandwari (Kandbari), Palampur, Kangra, Himachal Pradesh 176061",
    latitude: 32.1128427, longitude: 76.5760495, type: "Area" }
].map((entry) => ({ ...entry, postcode: "176061", pinCode: "176061", city: "Palampur",
  state: "Himachal Pradesh", district: "Kangra", provider: "himrideg-village" })));

export function bookingVillageMatches(query, bias) {
  const text = normalized(query);
  if (text.length < 2) return [];
  return [...BOOKING_VILLAGES, ...KANDWARI_SEARCH].flatMap((place) => {
    if (place.id === BOOKING_VILLAGES[0].id && isKamleharRoadQuery(text, place)) {
      const road = {
        ...place,
        id: place.id + "-kandwari-saperu-road",
        address: KAMLEHAR_ROAD.label + ", Palampur, Himachal Pradesh 176061",
        shortName: KAMLEHAR_ROAD.label,
        latitude: KAMLEHAR_ROAD.latitude,
        longitude: KAMLEHAR_ROAD.longitude,
        type: "Road"
      };
      const distanceKm = kmFrom(road, bias);
      return [{ ...road, ...(distanceKm == null ? {} : { distanceKm }) }];
    }
    const distanceKm = kmFrom(place, bias);
    const match = names(place).some((name) =>
      text === name || text === name + " 176061" ||
      (text.startsWith(name + " ") && /^(palampur|kangra|himachal pradesh)( |$)/.test(text.slice(name.length + 1))) ||
      (name.startsWith(text) && (place.type !== "School" || text.length >= 6) &&
        (distanceKm == null || distanceKm <= 35))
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

// Use the user's road label only where the provider confirms Kamlehar itself.
// The same road also serves other villages, so the road name alone is not enough.
export function withVillageInPinAddress(location, point) {
  if (!location?.address) return location;
  const village = BOOKING_VILLAGES[0];
  const distance = kmFrom(village, point);
  if (distance == null || distance > 1.25) return location;

  const normalize = (value) => " " + normalized(value) + " ";
  const aliases = names(village).map(normalize);
  const mentionsVillage = (value) => aliases.some((name) => normalize(value).includes(name));
  const confirmed = [location.village, location.hamlet, location.city, location.town, location.locality, location.suburb]
    .some(mentionsVillage);
  if (!confirmed) return location;
  if ([location.road, location.street, location.address, location.shortName].some(isKandwariSaperuRoad)) {
    return { ...location, address: KAMLEHAR_ROAD.label, shortName: KAMLEHAR_ROAD.label };
  }
  const prefix = (value) => {
    const label = String(value || "").trim();
    return mentionsVillage(label) ? label : [village.shortName, label].filter(Boolean).join(" · ");
  };
  return { ...location, address: prefix(location.address), shortName: prefix(location.shortName) };
}
