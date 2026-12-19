/* Serves the bundled English model to the OCR worker instead of fetching a .traineddata file. */
const _fetch = self.fetch.bind(self);
self.fetch = async (url, ...rest) => {
  if (String(url).endsWith('eng.traineddata.gz')) {
    if (!self.ENG_TRAINEDDATA_B64) importScripts('eng-traineddata.js');
    const bin = atob(self.ENG_TRAINEDDATA_B64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes);
  }
  return _fetch(url, ...rest);
};
importScripts('worker.min.js');
