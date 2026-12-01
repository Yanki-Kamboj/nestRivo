const apiBaseUrl = import.meta.env.VITE_API_URL || '/api';
const apiOrigin = /^https?:\/\//i.test(apiBaseUrl) ? new URL(apiBaseUrl).origin : '';

export function getImageUrl(imagePath) {
  if (!imagePath) return '';
  if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?!.*f_auto)/i.test(imagePath)) {
    return imagePath.replace('/image/upload/', '/image/upload/f_auto,q_auto/');
  }
  if (/^(https?:|data:|blob:)/i.test(imagePath)) return imagePath;
  return `${apiOrigin}${imagePath.startsWith('/') ? imagePath : `/${imagePath}`}`;
}
