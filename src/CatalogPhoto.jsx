import React, { useState } from 'react';
import { Alert, Button, Typography } from '@mui/material';
import PhotoMetadata from './PhotoMetadataTable.jsx';
import { nasaThumbnail } from './photoImages';

export default function CatalogPhoto({photo}) {
  const [failed, setFailed] = useState(false);
  return <section aria-label="Catalog photo metadata">
    <Alert severity="info" sx={{mb:2}}>Metadata only. Prediction maps are available for the existing 5,000 verified photos; this photo has not been added to that model release.</Alert>
    <div className="catalog-photo-layout"><PhotoMetadata photo={photo}/><div>
      {!failed ? <img className="catalog-source-photo" src={nasaThumbnail(photo.id)} alt={`NASA photograph ${photo.id}`} onError={()=>setFailed(true)}/> : <Alert severity="warning">NASA’s preview is unavailable. The metadata remains searchable.</Alert>}
      <Typography variant="body2" color="text.secondary" sx={{my:1}}>NASA source preview · full frame. The map footprint describes the catalog crop, which can cover only part of this photograph.</Typography>
      <Button href={photo.nasa_download_url} target="_blank" rel="noreferrer">Open full-resolution NASA photo</Button>
    </div></div>
  </section>;
}
