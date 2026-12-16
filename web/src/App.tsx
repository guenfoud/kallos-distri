import { lazy, type ComponentType } from 'react';
import { Route, Routes } from 'react-router';
import { Guard, RequireAuth } from './components/Gate';
import Layout from './components/Layout';
import DashboardPage from './pages/Dashboard';
import LegalPage from './pages/LegalPage';
import Login from './pages/Login';

/**
 * Every page but login, legal and the dashboard is loaded on first visit, so the first
 * screen downloads less on a phone connection. Layout shows <Loading /> meanwhile.
 */
function page<M extends object>(load: () => Promise<M>, name: keyof M & string = 'default' as keyof M & string) {
  return lazy(async () => ({ default: (await load())[name] as ComponentType<object> }));
}
const markets = () => import('./pages/Markets');
const marketDetail = () => import('./pages/MarketDetail');
const marketForm = () => import('./pages/MarketForm');
const visits = () => import('./pages/Visits');
const products = () => import('./pages/Products');
const inventory = () => import('./pages/Inventory');
const orders = () => import('./pages/Orders');
const orderForm = () => import('./pages/OrderForm');
const invoice = () => import('./pages/Invoice');
const payments = () => import('./pages/Payments');
const statements = () => import('./pages/Statements');
const users = () => import('./pages/Users');
const reports = () => import('./pages/Reports');
const misc = () => import('./pages/Misc');
const settings = () => import('./pages/Settings');

const MarketsList = page(markets);
const MarketDetail = page(marketDetail);
const MarketForm = page(marketForm);
const MarketStatementPage = page(statements, 'MarketStatementPage');
const VisitsPage = page(visits);
const VisitCheckout = page(visits, 'VisitCheckout');
const VisitEdit = page(visits, 'VisitEdit');
const ProductsList = page(products);
const ProductForm = page(products, 'ProductForm');
const ProductDetail = page(products, 'ProductDetail');
const Categories = page(products, 'Categories');
const InventoryPage = page(inventory);
const MovementForm = page(inventory, 'MovementForm');
const OrdersList = page(orders);
const OrderDetail = page(orders, 'OrderDetail');
const OrderForm = page(orderForm);
const InvoicePage = page(invoice);
const PaymentsList = page(payments);
const PaymentForm = page(payments, 'PaymentForm');
const PaymentEdit = page(payments, 'PaymentEdit');
const PaymentReceiptPage = page(statements, 'PaymentReceiptPage');
const DebtsPage = page(payments, 'DebtsPage');
const UsersList = page(users);
const UserCreate = page(users, 'UserCreate');
const UserEdit = page(users, 'UserEdit');
const ReportsPage = page(reports);
const ActivityPage = page(misc, 'ActivityPage');
const SearchPage = page(misc, 'SearchPage');
const LocationsPage = page(misc, 'LocationsPage');
const NotFound = page(misc, 'NotFound');
const SettingsPage = page(settings);

/**
 * Routes (spec §4). Static hosts serve index.html for unknown paths (Cloudflare
 * Pages does this natively when the build has no 404.html), so deep links work
 * without a _redirects file.
 */
export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/privacy" element={<LegalPage doc="privacy" />} />
      <Route path="/terms" element={<LegalPage doc="terms" />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />

        <Route path="markets" element={<Guard perm="markets.read"><MarketsList /></Guard>} />
        <Route path="markets/new" element={<Guard perm="markets.create"><MarketForm /></Guard>} />
        <Route path="markets/:id" element={<Guard perm="markets.read"><MarketDetail /></Guard>} />
        <Route path="markets/:id/statement" element={<Guard perm="debts.read"><MarketStatementPage /></Guard>} />
        <Route path="markets/:id/edit" element={<Guard perm="markets.update"><MarketForm /></Guard>} />

        <Route path="visits" element={<Guard perm="visits.read"><VisitsPage /></Guard>} />
        <Route path="visits/:id/checkout" element={<Guard perm="visits.checkin"><VisitCheckout /></Guard>} />
        <Route path="visits/:id/edit" element={<Guard perm="visits.edit"><VisitEdit /></Guard>} />

        <Route path="products" element={<Guard perm="products.read"><ProductsList /></Guard>} />
        <Route path="products/new" element={<Guard perm="products.write"><ProductForm /></Guard>} />
        <Route path="products/categories" element={<Guard perm="products.write"><Categories /></Guard>} />
        <Route path="products/:id" element={<Guard perm="products.read"><ProductDetail /></Guard>} />
        <Route path="products/:id/edit" element={<Guard perm="products.write"><ProductForm /></Guard>} />

        <Route path="inventory" element={<Guard perm="inventory.read"><InventoryPage /></Guard>} />
        <Route path="inventory/movements/new" element={<Guard perm="inventory.write"><MovementForm /></Guard>} />

        <Route path="orders" element={<Guard perm="orders.read"><OrdersList /></Guard>} />
        <Route path="orders/new" element={<Guard perm="orders.create"><OrderForm /></Guard>} />
        <Route path="orders/:id" element={<Guard perm="orders.read"><OrderDetail /></Guard>} />
        <Route path="orders/:id/edit" element={<Guard perm="orders.edit"><OrderForm key="edit" /></Guard>} />
        <Route path="orders/:id/invoice" element={<Guard perm="orders.read"><InvoicePage /></Guard>} />

        <Route path="payments" element={<Guard perm="payments.read"><PaymentsList /></Guard>} />
        <Route path="payments/new" element={<Guard perm="payments.create"><PaymentForm /></Guard>} />
        <Route path="payments/:id/edit" element={<Guard perm="payments.read"><PaymentEdit /></Guard>} />
        <Route path="payments/:id/receipt" element={<Guard perm="payments.read"><PaymentReceiptPage /></Guard>} />
        <Route path="debts" element={<Guard perm="debts.read"><DebtsPage /></Guard>} />

        <Route path="users" element={<Guard perm="users.read"><UsersList /></Guard>} />
        <Route path="users/new" element={<Guard perm="users.create"><UserCreate /></Guard>} />
        <Route path="users/:id" element={<Guard perm="users.update"><UserEdit /></Guard>} />

        <Route path="reports" element={<Guard perm="reports.financial"><ReportsPage /></Guard>} />
        <Route path="activity" element={<Guard perm="activity.read"><ActivityPage /></Guard>} />
        <Route path="search" element={<Guard perm="search.use"><SearchPage /></Guard>} />
        <Route path="locations" element={<Guard perm="locations.readAll"><LocationsPage /></Guard>} />
        <Route path="settings" element={<SettingsPage />} />

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
