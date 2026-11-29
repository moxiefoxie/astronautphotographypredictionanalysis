import { createSearchIndex, querySearch } from './searchIndex.js';
import { readCompressedJSON } from './staticCatalogIO.js';
let index;
self.onmessage = async ({data}) => {
  try {
    let result;
    if (data.type === 'init') {
      index = createSearchIndex(await readCompressedJSON(data.base, data.manifest.index), data.manifest, data.nativePhotos);
      result = index.facets;
    } else {
      if (!index) throw new Error('Search catalog is still loading.');
      result = data.type === 'lookup' ? index.byId.get(data.id) : querySearch(index, data.filters, data.options);
    }
    self.postMessage({requestId: data.requestId, result});
  } catch (error) { self.postMessage({requestId: data.requestId, error: error.message}); }
};
