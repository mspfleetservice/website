// The admin app's page of one customer, /customer/: initAdminCustomer (src/scripts/admin-customer.ts) for this document, its window and its fetch.
import { initAdminCustomer } from '../admin-customer.ts';

void initAdminCustomer(document, window, window.fetch.bind(window));
