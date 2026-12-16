import { Router } from 'express';
import multer from 'multer';
import { config } from '../config';
import { authorize } from '../lib/permissions';
import { actorOf } from '../middleware/auth';
import * as inventory from '../services/inventoryService';
import * as products from '../services/productService';
import { storeImage } from '../services/uploadService';

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploadMaxBytes, files: 1, fields: 10 },
});

// ── products, categories, batches, prices ────────────────────────────────────
export const productsRouter = Router();

productsRouter.get('/products', async (req, res) => {
  res.json(await products.listProducts(actorOf(req), req.query));
});
productsRouter.post('/products', async (req, res) => {
  res.status(201).json(await products.createProduct(actorOf(req), req.body));
});
productsRouter.get('/products/:id', async (req, res) => {
  res.json(await products.getProduct(actorOf(req), req.params.id));
});
productsRouter.patch('/products/:id', async (req, res) => {
  res.json(await products.updateProduct(actorOf(req), req.params.id, req.body));
});
productsRouter.delete('/products/:id', async (req, res) => {
  await products.deleteProduct(actorOf(req), req.params.id);
  res.status(204).end();
});
productsRouter.post(
  '/products/:id/photo',
  (req, _res, next) => {
    authorize(actorOf(req), 'products.write'); // before the multipart body is read
    next();
  },
  imageUpload.single('file'),
  async (req, res) => {
    const actor = actorOf(req);
    await products.getProduct(actor, req.params.id); // 404 before storing anything
    const uploaded = await storeImage(actor, req.file);
    res.json(await products.setProductPhoto(actor, req.params.id, uploaded.path));
  },
);
productsRouter.get('/products/:id/price-history', async (req, res) => {
  res.json({ items: await products.priceHistory(actorOf(req), req.params.id) });
});
productsRouter.patch('/products/:id/price', async (req, res) => {
  res.json(await products.setBasePrice(actorOf(req), req.params.id, req.body));
});
productsRouter.get('/products/:id/batches', async (req, res) => {
  res.json({ items: await products.listBatches(actorOf(req), req.params.id) });
});
productsRouter.post('/products/:id/batches', async (req, res) => {
  res.status(201).json(await products.createBatch(actorOf(req), req.params.id, req.body));
});

productsRouter.get('/categories', async (req, res) => {
  res.json({ items: await products.listCategories(actorOf(req)) });
});
productsRouter.post('/categories', async (req, res) => {
  res.status(201).json(await products.createCategory(actorOf(req), req.body));
});
productsRouter.patch('/categories/:id', async (req, res) => {
  res.json(await products.updateCategory(actorOf(req), req.params.id, req.body));
});
productsRouter.delete('/categories/:id', async (req, res) => {
  await products.deleteCategory(actorOf(req), req.params.id);
  res.status(204).end();
});

// ── inventory (CEO / Stocker) ────────────────────────────────────────────────
export const inventoryRouter = Router();

inventoryRouter.get('/', async (req, res) => {
  res.json({ items: await inventory.inventorySummary(actorOf(req)) });
});
inventoryRouter.get('/levels', async (req, res) => {
  res.json({ items: await inventory.stockLevels(actorOf(req)) });
});
inventoryRouter.get('/movements', async (req, res) => {
  res.json(await inventory.listMovements(actorOf(req), req.query));
});
inventoryRouter.post('/movements', async (req, res) => {
  res.status(201).json(await inventory.createMovement(actorOf(req), req.body));
});
inventoryRouter.get('/expiring', async (req, res) => {
  res.json({ items: await inventory.expiringBatches(actorOf(req), req.query) });
});
