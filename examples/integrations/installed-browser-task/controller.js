async function main() {
  await page.type('#order-id', params.orderId);
  await page.click('#lookup');
  await page.waitForSelector('#matched-order');
  const orderId = (await page.locator('#matched-order').textContent()).trim();
  const status = (await page.locator('#order-status').textContent()).trim();
  const total = (await page.locator('#order-total').textContent()).trim();
  if (orderId !== params.orderId || !status || !total) throw new Error('Order verification failed');
  return {orderId, status, total};
}
