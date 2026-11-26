import type { LoaderFunctionArgs } from "react-router";
import { redirect, Form, useLoaderData } from "react-router";

import { login } from "../../shopify.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Mulla Payment for Shopify</h1>
        <p className={styles.text}>
          Take payments from customers in Rwanda through Mulla: MTN Mobile Money and Airtel Money today.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>Pay right after ordering</strong>. Customers tap Pay with
            Mulla on the Thank-you or order page and approve on their phone.
          </li>
          <li>
            <strong>Orders marked paid automatically</strong>. Tagged and noted
            with the Mulla reference, within seconds.
          </li>
          <li>
            <strong>Test first</strong>. Sandbox mode lets you try every step
            before taking real payments.
          </li>
        </ul>
      </div>
    </div>
  );
}
