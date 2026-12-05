// Browsers report a request that never reached the server with these
// messages (Chrome, Firefox, Safari, React Native). They mean "no connection",
// so the interface explains it in words instead of showing them.
export const isNetworkErrorMessage = (message: unknown): boolean =>
  /failed to fetch|networkerror|load failed|network request failed|err_name_not_resolved|err_internet_disconnected/i.test(String(message || ''));
