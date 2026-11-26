import { emoji as e } from '../../config/config.js';
import { parseJsonArg } from './_utils.js';
import { getErrorMessage } from '../../utils/error-message.js';

/**
 * @param {unknown} value
 * @returns {import('baileys').ProductCreate|null}
 */
const parseProductCreate = (value) => {
  if (value === null || typeof value !== 'object') return null;
  const product = /** @type {Record<string, unknown>} */ (value);
  if (
    typeof product['name'] !== 'string' ||
    typeof product['description'] !== 'string' ||
    typeof product['price'] !== 'number' ||
    typeof product['currency'] !== 'string' ||
    (product['retailerId'] !== undefined && typeof product['retailerId'] !== 'string') ||
    (product['url'] !== undefined && typeof product['url'] !== 'string') ||
    (product['isHidden'] !== undefined && typeof product['isHidden'] !== 'boolean') ||
    (product['originCountryCode'] !== undefined &&
      typeof product['originCountryCode'] !== 'string') ||
    !Array.isArray(product['images'])
  ) {
    return null;
  }

  const images = product['images'].filter(
    (image) =>
      Buffer.isBuffer(image) ||
      (image !== null &&
        typeof image === 'object' &&
        'url' in image &&
        (typeof image.url === 'string' || image.url instanceof URL)),
  );
  if (images.length !== product['images'].length) return null;

  return {
    name: product['name'],
    retailerId: typeof product['retailerId'] === 'string' ? product['retailerId'] : undefined,
    url: typeof product['url'] === 'string' ? product['url'] : undefined,
    description: product['description'],
    price: product['price'],
    currency: product['currency'],
    isHidden: typeof product['isHidden'] === 'boolean' ? product['isHidden'] : undefined,
    originCountryCode:
      typeof product['originCountryCode'] === 'string' ? product['originCountryCode'] : undefined,
    images,
  };
};

/**
 * @param {unknown} value
 * @returns {import('baileys').ProductUpdate|null}
 */
const parseProductUpdate = (value) => {
  const product = parseProductCreate(value);
  if (!product) return null;
  const { originCountryCode: _originCountryCode, ...update } = product;
  return update;
};

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['businessproduct'],
  desc: 'Create, update or delete business products',

  run: async ({ text, sonic }, args) => {
    const action = args[0]?.toLowerCase();
    if (!action) return text(`${e.warn} Use: businessproduct <create|update|delete> ...`);

    try {
      if (action === 'create') {
        const json = args.slice(1).join(' ');
        const payload = parseProductCreate(parseJsonArg(json));
        if (!payload) return text(`${e.warn} Provide product JSON.`);
        const result = await sonic.productCreate(payload);
        return text(`${e.check} Product created: ${JSON.stringify(result)}`);
      }

      if (action === 'update') {
        const id = args[1];
        const json = args.slice(2).join(' ');
        const payload = parseProductUpdate(parseJsonArg(json));
        if (!id || !payload) return text(`${e.warn} Use: businessproduct update <id> <json>`);
        const result = await sonic.productUpdate(id, payload);
        return text(`${e.check} Product updated: ${JSON.stringify(result)}`);
      }

      if (action === 'delete') {
        const ids = args[1]
          ?.split(',')
          .map((id) => id.trim())
          .filter(Boolean);
        if (!ids?.length) return text(`${e.warn} Use: businessproduct delete <id1,id2,...>`);
        const result = await sonic.productDelete(ids);
        return text(`${e.check} Products deleted: ${JSON.stringify(result)}`);
      }

      return text(`${e.warn} Unknown product action: ${action}`);
    } catch (err) {
      return text(`${e.cross} Failed to execute product action. ${getErrorMessage(err) || ''}`);
    }
  },
};
