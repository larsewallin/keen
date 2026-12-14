// The Upload statements tab (owner, 2026-10-21): every signed-in organisation sees "Coming soon" in place of the template
// download and upload. The template upload (src/pages/UploadPage.jsx, the server's upload route behind FILE_UPLOADS and
// FILE_UPLOADS_ORGS) stays in the code, not shown, while the any-format reader is planned.
import { PRODUCT_NAME } from './product.js';

export const UPLOAD_COMING_SOON = true;
export const UPLOAD_COMING_SOON_TEXT = `Coming soon: upload a company's financial statements in any format (PDF, scan, spreadsheet) and ${PRODUCT_NAME} reads them for you. You confirm the figures; ${PRODUCT_NAME} scores them.`;
