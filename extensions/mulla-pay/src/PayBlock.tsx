/** The block shown on both pages: amount, one button, short instructions. */
export function PayBlock(props: { url: string; heading: string; body: string; button: string; hint: string }) {
  return (
    <s-section heading={props.heading}>
      <s-stack gap="base">
        <s-text>{props.body}</s-text>
        <s-button href={props.url} variant="primary" inlineSize="fill">
          {props.button}
        </s-button>
        <s-text color="subdued">{props.hint}</s-text>
      </s-stack>
    </s-section>
  );
}
