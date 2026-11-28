import type { ResolutionTier } from '../types/panorama';

export interface ImageResolution {
  requested: ResolutionTier;
  targetWidth: number;
  targetHeight: number;
  width: number | null;
  height: number | null;
  panoramaWidth: number | null;
  panoramaHeight: number | null;
  status: 'met' | 'below-request' | 'unverified';
}

export function inspectImageResolution(imageUrl: string, resolution: ResolutionTier): ImageResolution;

export const RESOLUTION_TIERS: readonly ['1K', '2K', '4K'];

export function supportsRequestedResolution(maxResolution: string | undefined, requestedResolution: ResolutionTier): boolean;

export function buildImageModelRequest(
  endpoint: { baseUrl: string; model: string; apiKey?: string },
  input: { prompt: string; referenceImages?: string[]; resolution?: ResolutionTier }
): {
  url: string;
  headers: Record<string, string>;
  mode: 'google-imagen' | 'google-gemini' | 'google-interactions' | 'chat' | 'images';
  payload: Record<string, unknown> | FormData;
};

export const IMAGE_GENERATION_TIMEOUT_MS: number;
