const DATABASE = 'photo-map-library';
const publicUrls = new Map();
let databasePromise;

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('places', { keyPath: 'id' });
        request.result.createObjectStore('photos', { keyPath: 'id' });
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          databasePromise = undefined;
        };
        resolve(database);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => {
      databasePromise = undefined;
      throw error;
    });
  }
  return databasePromise;
}

function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function objectUrl(id, blob) {
  if (!publicUrls.has(id)) publicUrls.set(id, URL.createObjectURL(blob));
  return publicUrls.get(id);
}

// Keep originals in IndexedDB. A URL is only needed when an image is shown.
export async function loadSavedPlaces() {
  const db = await openDatabase();
  const transaction = db.transaction(['places', 'photos']);
  const [locations, files] = await Promise.all([
    requestValue(transaction.objectStore('places').getAll()),
    requestValue(transaction.objectStore('photos').getAll()),
  ]);
  const places = new Map(locations.sort((a, b) => a.order - b.order)
    .map(({ order, ...place }) => [place.id, {
      ...place,
      photos: [],
      date: '',
      get cover() { return this.photos[0]?.preview || ''; }
    }]));
  for (const { id, placeId, blob, thumbnail, title, date, lat, lon } of files.sort((a, b) => a.order - b.order)) {
    const place = places.get(placeId);
    if (!place) continue;
    const photo = {
      id, title, date,
      get src() { return objectUrl(id, blob); },
      get preview() { return thumbnail ? objectUrl('thumb:' + id, thumbnail) : this.src; }
    };
    if (Number.isFinite(lat) && Number.isFinite(lon)) Object.assign(photo, { lat, lon });
    place.photos.push(photo);
    if (date > place.date) place.date = date;
  }
  return [...places.values()];
}

export async function storeImport(locations, photos) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['places', 'photos'], 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('写入失败'));
    const placesStore = tx.objectStore('places');
    const photosStore = tx.objectStore('photos');
    // Counts and writes share one transaction so parallel tabs append in order.
    const placeCount = placesStore.count();
    placeCount.onsuccess = () => {
      let order = placeCount.result;
      for (const { id, name, country = '', region = '其他', en = '', lat, lon } of locations.values()) {
        const existing = placesStore.getKey(id);
        existing.onsuccess = () => {
          if (existing.result === undefined) placesStore.add({ id, name, country, region, en, lat, lon, order: order++ });
        };
      }
    };
    const photoCount = photosStore.count();
    photoCount.onsuccess = () => {
      let order = photoCount.result;
      for (const photo of photos) photosStore.add({ ...photo, order: order++ });
    };
  }).catch(error => {
    if (error?.name !== 'QuotaExceededError' || !photos.some(photo => photo.thumbnail)) throw error;
    // A failed transaction wrote nothing. Give the originals the remaining space.
    return storeImport(locations, photos.map(({ thumbnail, ...original }) => original));
  });
}
