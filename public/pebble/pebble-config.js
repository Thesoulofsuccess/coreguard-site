/* Pebble settings. Pebble stays hidden until apiKey and projectId are filled in.
 * Firebase console > Project settings > General > Your apps > Web app > SDK setup (Config).
 * These values are public by design; Firebase protects them with Authorized domains.
 */
window.PEBBLE_CONFIG = {
  firebase: {
    apiKey: '',
    authDomain: 'coreguard-pebble.firebaseapp.com',
    projectId: 'coreguard-pebble',
    appId: ''
  }
};
