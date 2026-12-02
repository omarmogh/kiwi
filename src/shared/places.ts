// Cities you can pick for the weather chip, sunset times and prayer times.
// Chosen from a list rather than typed, so there's nothing to misspell and the
// coordinates are known offline. Each country carries the prayer-time method
// its own authority uses; Settings lets you pick another.
import type { MethodId } from "./prayer";

export type Place = { city: string; country: string; lat: number; lon: number };

type Country = [name: string, method: MethodId, cities: [city: string, lat: number, lon: number][]];

export const COUNTRIES: Country[] = [
  ["Algeria", "algeria", [["Algiers", 36.75, 3.06], ["Oran", 35.7, -0.63], ["Constantine", 36.37, 6.61]]],
  ["Australia", "mwl", [["Sydney", -33.87, 151.21], ["Melbourne", -37.81, 144.96], ["Brisbane", -27.47, 153.03], ["Perth", -31.95, 115.86]]],
  ["Bahrain", "gulf", [["Manama", 26.23, 50.59]]],
  ["Bangladesh", "karachi", [["Dhaka", 23.81, 90.41], ["Chittagong", 22.36, 91.78]]],
  ["Bosnia and Herzegovina", "mwl", [["Sarajevo", 43.86, 18.41]]],
  ["Canada", "isna", [["Toronto", 43.65, -79.38], ["Montreal", 45.5, -73.57], ["Vancouver", 49.28, -123.12], ["Calgary", 51.05, -114.07], ["Ottawa", 45.42, -75.7]]],
  ["China", "mwl", [["Beijing", 39.9, 116.41], ["Shanghai", 31.23, 121.47], ["Urumqi", 43.83, 87.62]]],
  ["Egypt", "egypt", [["Cairo", 30.04, 31.24], ["Alexandria", 31.2, 29.92], ["Giza", 30.01, 31.21], ["Luxor", 25.69, 32.64], ["Aswan", 24.09, 32.9], ["Port Said", 31.26, 32.3], ["Mansoura", 31.04, 31.38]]],
  ["France", "france", [["Paris", 48.86, 2.35], ["Marseille", 43.3, 5.37], ["Lyon", 45.76, 4.84], ["Toulouse", 43.6, 1.44]]],
  ["Germany", "mwl", [["Berlin", 52.52, 13.4], ["Hamburg", 53.55, 9.99], ["Munich", 48.14, 11.58], ["Cologne", 50.94, 6.96], ["Frankfurt", 50.11, 8.68]]],
  ["India", "karachi", [["Delhi", 28.61, 77.21], ["Mumbai", 19.08, 72.88], ["Hyderabad", 17.39, 78.49], ["Bangalore", 12.97, 77.59], ["Kolkata", 22.57, 88.36], ["Chennai", 13.08, 80.27]]],
  ["Indonesia", "singapore", [["Jakarta", -6.21, 106.85], ["Surabaya", -7.25, 112.75], ["Bandung", -6.92, 107.61], ["Medan", 3.6, 98.67]]],
  ["Iran", "tehran", [["Tehran", 35.69, 51.39], ["Mashhad", 36.3, 59.61], ["Isfahan", 32.65, 51.67], ["Shiraz", 29.59, 52.58]]],
  ["Iraq", "mwl", [["Baghdad", 33.31, 44.36], ["Basra", 30.51, 47.81], ["Erbil", 36.19, 44.01], ["Mosul", 36.34, 43.13], ["Najaf", 32.0, 44.34]]],
  ["Ireland", "mwl", [["Dublin", 53.35, -6.26]]],
  ["Italy", "mwl", [["Rome", 41.9, 12.5], ["Milan", 45.46, 9.19]]],
  ["Jordan", "jordan", [["Amman", 31.95, 35.93], ["Irbid", 32.56, 35.85], ["Zarqa", 32.07, 36.09], ["Aqaba", 29.53, 35.01]]],
  ["Kazakhstan", "russia", [["Almaty", 43.24, 76.89], ["Astana", 51.17, 71.45]]],
  ["Kuwait", "kuwait", [["Kuwait City", 29.37, 47.98], ["Hawalli", 29.33, 48.03], ["Salmiya", 29.33, 48.08], ["Jahra", 29.34, 47.66], ["Ahmadi", 29.08, 48.08], ["Farwaniya", 29.28, 47.96]]],
  ["Lebanon", "mwl", [["Beirut", 33.89, 35.5], ["Tripoli", 34.43, 35.84], ["Sidon", 33.56, 35.37]]],
  ["Libya", "egypt", [["Tripoli", 32.89, 13.19], ["Benghazi", 32.12, 20.07]]],
  ["Malaysia", "singapore", [["Kuala Lumpur", 3.14, 101.69], ["Penang", 5.41, 100.33], ["Johor Bahru", 1.49, 103.74]]],
  ["Morocco", "morocco", [["Casablanca", 33.57, -7.59], ["Rabat", 34.02, -6.84], ["Marrakesh", 31.63, -7.98], ["Fes", 34.03, -5.0], ["Tangier", 35.76, -5.83]]],
  ["Netherlands", "mwl", [["Amsterdam", 52.37, 4.9], ["Rotterdam", 51.92, 4.48]]],
  ["Nigeria", "mwl", [["Lagos", 6.52, 3.38], ["Abuja", 9.06, 7.5], ["Kano", 12.0, 8.52]]],
  ["Oman", "gulf", [["Muscat", 23.59, 58.41], ["Salalah", 17.02, 54.09], ["Sohar", 24.35, 56.71]]],
  ["Pakistan", "karachi", [["Karachi", 24.86, 67.0], ["Lahore", 31.55, 74.34], ["Islamabad", 33.68, 73.05], ["Peshawar", 34.01, 71.58], ["Faisalabad", 31.42, 73.08]]],
  ["Palestine", "jordan", [["Jerusalem", 31.78, 35.22], ["Gaza", 31.5, 34.47], ["Ramallah", 31.9, 35.2], ["Nablus", 32.22, 35.25], ["Hebron", 31.53, 35.1]]],
  ["Qatar", "qatar", [["Doha", 25.29, 51.53], ["Al Wakrah", 25.17, 51.6]]],
  ["Russia", "russia", [["Moscow", 55.76, 37.62], ["Kazan", 55.8, 49.11], ["Grozny", 43.32, 45.69], ["Saint Petersburg", 59.93, 30.34]]],
  ["Saudi Arabia", "makkah", [["Makkah", 21.42, 39.83], ["Madinah", 24.47, 39.61], ["Riyadh", 24.71, 46.68], ["Jeddah", 21.49, 39.19], ["Dammam", 26.43, 50.1], ["Khobar", 26.22, 50.2], ["Taif", 21.27, 40.42], ["Abha", 18.22, 42.51], ["Tabuk", 28.38, 36.57]]],
  ["Senegal", "mwl", [["Dakar", 14.72, -17.47]]],
  ["Singapore", "singapore", [["Singapore", 1.35, 103.82]]],
  ["Somalia", "mwl", [["Mogadishu", 2.05, 45.32], ["Hargeisa", 9.56, 44.06]]],
  ["South Africa", "mwl", [["Johannesburg", -26.2, 28.05], ["Cape Town", -33.92, 18.42], ["Durban", -29.86, 31.02]]],
  ["Spain", "mwl", [["Madrid", 40.42, -3.7], ["Barcelona", 41.39, 2.17]]],
  ["Sudan", "egypt", [["Khartoum", 15.5, 32.56], ["Port Sudan", 19.62, 37.22]]],
  ["Sweden", "mwl", [["Stockholm", 59.33, 18.07], ["Malmo", 55.6, 13.0]]],
  ["Syria", "egypt", [["Damascus", 33.51, 36.28], ["Aleppo", 36.2, 37.13], ["Homs", 34.73, 36.71]]],
  ["Tunisia", "tunisia", [["Tunis", 36.81, 10.18], ["Sfax", 34.74, 10.76], ["Sousse", 35.83, 10.64]]],
  ["Turkey", "turkey", [["Istanbul", 41.01, 28.98], ["Ankara", 39.93, 32.86], ["Izmir", 38.42, 27.14], ["Bursa", 40.19, 29.06], ["Konya", 37.87, 32.48]]],
  ["United Arab Emirates", "dubai", [["Dubai", 25.2, 55.27], ["Abu Dhabi", 24.45, 54.38], ["Sharjah", 25.35, 55.42], ["Ajman", 25.41, 55.51], ["Al Ain", 24.21, 55.74], ["Ras Al Khaimah", 25.79, 55.94]]],
  ["United Kingdom", "mwl", [["London", 51.51, -0.13], ["Birmingham", 52.49, -1.89], ["Manchester", 53.48, -2.24], ["Leeds", 53.8, -1.55], ["Glasgow", 55.86, -4.25], ["Bradford", 53.8, -1.76]]],
  ["United States", "isna", [["New York", 40.71, -74.01], ["Los Angeles", 34.05, -118.24], ["Chicago", 41.88, -87.63], ["Houston", 29.76, -95.37], ["Dallas", 32.78, -96.8], ["Dearborn", 42.32, -83.18], ["Washington", 38.91, -77.04], ["San Francisco", 37.77, -122.42], ["Seattle", 47.61, -122.33], ["Atlanta", 33.75, -84.39], ["Miami", 25.76, -80.19], ["Boston", 42.36, -71.06]]],
  ["Uzbekistan", "russia", [["Tashkent", 41.3, 69.24], ["Samarkand", 39.65, 66.96]]],
  ["Yemen", "makkah", [["Sanaa", 15.37, 44.19], ["Aden", 12.79, 45.02]]],
];

export const country = (name: string) => COUNTRIES.find((c) => c[0] === name);

/** A city from the list, or null. */
export function findPlace(countryName: string, city: string): Place | null {
  const c = country(countryName)?.[2].find((x) => x[0] === city);
  return c ? { city: c[0], country: countryName, lat: c[1], lon: c[2] } : null;
}

/** The method a country's own authority uses (Muslim World League if not listed). */
export const countryMethod = (name: string): MethodId => country(name)?.[1] ?? "mwl";
