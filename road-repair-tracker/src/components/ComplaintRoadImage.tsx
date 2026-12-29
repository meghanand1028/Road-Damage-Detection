import React, { useEffect, useState } from 'react';
import { Image, ImageProps, ImageSourcePropType } from 'react-native';

export const ROAD_DAMAGE_ASSETS = {
  pothole: require('../../assets/road-pothole.jpg'),
  cluster: require('../../assets/road-cluster.jpg'),
  crack: require('../../assets/road-crack.jpg'),
  manhole: require('../../assets/road-manhole.jpg'),
} as const;

export function getFallbackRoadAsset(category?: string, uri?: string): ImageSourcePropType {
  if (uri === 'local:cluster') return ROAD_DAMAGE_ASSETS.cluster;
  if (uri === 'local:crack') return ROAD_DAMAGE_ASSETS.crack;
  if (uri === 'local:manhole') return ROAD_DAMAGE_ASSETS.manhole;
  if (uri === 'local:pothole') return ROAD_DAMAGE_ASSETS.pothole;

  switch (category) {
    case 'Deep Crack':
      return ROAD_DAMAGE_ASSETS.crack;
    case 'Manhole Defect':
    case 'Sinkhole':
      return ROAD_DAMAGE_ASSETS.manhole;
    case 'Faded Markings':
      return ROAD_DAMAGE_ASSETS.cluster;
    case 'Pothole':
    default:
      return ROAD_DAMAGE_ASSETS.pothole;
  }
}

export function getComplaintImageSource(uri?: string, category?: string): ImageSourcePropType {
  const trimmed = (uri || '').trim();
  if (
    !trimmed ||
    trimmed.startsWith('local:') ||
    trimmed.includes('lh3.googleusercontent.com/aida-public/')
  ) {
    return getFallbackRoadAsset(category, trimmed);
  }
  return { uri: trimmed };
}

interface ComplaintRoadImageProps extends Omit<ImageProps, 'source'> {
  uri?: string;
  category?: string;
}

export function ComplaintRoadImage({
  uri,
  category,
  onError,
  ...rest
}: ComplaintRoadImageProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [uri, category]);

  const source = hasError
    ? getFallbackRoadAsset(category, uri)
    : getComplaintImageSource(uri, category);

  return (
    <Image
      {...rest}
      source={source}
      onError={(e) => {
        if (!hasError) setHasError(true);
        onError?.(e);
      }}
    />
  );
}
