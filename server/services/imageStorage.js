const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { v2: cloudinary } = require('cloudinary');
const { AppError } = require('../utils/AppError');

const uploadDirectory = path.resolve(__dirname, '../../uploads');
const imageFormats = {
  'image/jpeg': buffer => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  'image/png': buffer => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': buffer => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP',
};

const getCloudinaryConfig = () => ({
  cloudName: process.env.CLOUDINARY_CLOUD_NAME,
  apiKey: process.env.CLOUDINARY_API_KEY,
  apiSecret: process.env.CLOUDINARY_API_SECRET,
});

const configureCloudinary = () => {
  const config = getCloudinaryConfig();
  const configuredValues = Object.values(config).filter(Boolean).length;
  if (configuredValues && configuredValues !== Object.keys(config).length) {
    throw new AppError('Cloudinary image storage configuration is incomplete.', 503);
  }
  if (!configuredValues) {
    if (process.env.NODE_ENV === 'production') {
      throw new AppError('Cloudinary image storage must be configured in production.', 503);
    }
    return false;
  }

  cloudinary.config({
    cloud_name: config.cloudName,
    api_key: config.apiKey,
    api_secret: config.apiSecret,
    secure: true,
  });
  return true;
};

const validateImageStorageConfig = () => {
  configureCloudinary();
};

const validateImage = file => {
  const matches = imageFormats[file.mimetype];
  if (!matches || !file.buffer || !matches(file.buffer)) {
    throw new AppError('One or more photos are not valid JPG, PNG, or WebP images.', 400);
  }
};

const uploadToCloudinary = file => new Promise((resolve, reject) => {
  const stream = cloudinary.uploader.upload_stream({
    folder: 'nestrivo/properties',
    resource_type: 'image',
    allowed_formats: ['jpg', 'png', 'webp'],
  }, (error, result) => {
    if (error) return reject(error);
    if (!result?.secure_url || !result.public_id) {
      return reject(new Error('Cloudinary returned an incomplete upload response.'));
    }
    resolve({ url: result.secure_url, publicId: result.public_id, provider: 'cloudinary' });
  });
  stream.end(file.buffer);
});

const uploadToLocalDisk = async file => {
  const extension = file.mimetype === 'image/jpeg' ? '.jpg' : file.mimetype === 'image/png' ? '.png' : '.webp';
  const filename = `${crypto.randomBytes(16).toString('hex')}${extension}`;
  await fs.mkdir(uploadDirectory, { recursive: true });
  await fs.writeFile(path.join(uploadDirectory, filename), file.buffer, { flag: 'wx' });
  return { url: `/api/uploads/${filename}`, publicId: filename, provider: 'local' };
};

const getManagedLocalPath = url => {
  const prefix = '/api/uploads/';
  if (typeof url !== 'string' || !url.startsWith(prefix)) return null;
  const filename = url.slice(prefix.length);
  if (!/^[a-f\d]{32}\.(?:jpg|png|webp)$/i.test(filename)) return null;
  return path.join(uploadDirectory, filename);
};

const deleteImageAsset = async asset => {
  if (asset.provider === 'cloudinary' && asset.publicId) {
    if (!configureCloudinary()) throw new Error('Cloudinary is not configured.');
    const result = await cloudinary.uploader.destroy(asset.publicId, {
      resource_type: 'image',
      invalidate: true,
    });
    if (!['ok', 'not found'].includes(result.result)) {
      throw new Error('Cloudinary did not confirm image deletion.');
    }
    return;
  }

  if (asset.provider === 'local') {
    const localPath = getManagedLocalPath(asset.url);
    if (!localPath) return;
    try {
      await fs.unlink(localPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
};

const cleanupImageAssets = async assets => {
  const results = await Promise.allSettled(assets.map(deleteImageAsset));
  return results
    .filter(result => result.status === 'rejected')
    .map(result => result.reason);
};

const uploadImages = async files => {
  if (!files.length) return [];
  files.forEach(validateImage);
  const useCloudinary = configureCloudinary();
  const settled = await Promise.allSettled(
    files.map(file => (useCloudinary ? uploadToCloudinary(file) : uploadToLocalDisk(file))),
  );
  const uploaded = settled
    .filter(result => result.status === 'fulfilled')
    .map(result => result.value);
  const failed = settled.find(result => result.status === 'rejected');

  if (failed) {
    const cleanupErrors = await cleanupImageAssets(uploaded);
    cleanupErrors.forEach(cleanupError => {
      console.error('Failed to clean up a partially uploaded listing photo:', cleanupError.message);
    });
    const error = failed.reason;
    if (error instanceof AppError) throw error;
    console.error('Listing photo upload failed:', error.message);
    throw new AppError('One or more photos could not be uploaded. Please try again.', 502);
  }

  return uploaded;
};

const getPropertyImageAssets = property => {
  const assets = property.imageAssets || [];
  const trackedUrls = new Set(assets.map(asset => asset.url));
  const legacyAssets = (property.images || [])
    .filter(url => !trackedUrls.has(url))
    .map(url => ({ url, provider: 'local' }));
  return [...assets.map(asset => asset.toObject ? asset.toObject() : asset), ...legacyAssets];
};

module.exports = {
  cleanupImageAssets,
  getPropertyImageAssets,
  uploadImages,
  validateImageStorageConfig,
};
