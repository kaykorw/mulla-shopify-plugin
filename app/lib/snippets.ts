/**
 * Liquid for the Order confirmation email (Settings → Notifications → Order confirmation).
 * {{GATEWAY}} is replaced with the shop's manual payment method name before showing it.
 */
export const EMAIL_SNIPPET = `{% if financial_status == "pending" %}
  {% assign mulla_gateway = "{{GATEWAY}}" %}
  {% for transaction in transactions %}
    {% if transaction.gateway_display_name == mulla_gateway %}
      <p>Your order is waiting for payment.
        <a href="{{ order_status_url }}">Pay with Mobile Money</a>
        to approve it on your phone.</p>
      {% break %}
    {% endif %}
  {% endfor %}
{% endif %}`;
