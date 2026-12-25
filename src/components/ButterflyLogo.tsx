/**
 * Locked VYRA butterfly-person SVG wordmark reused verbatim from
 * design/VYRA_3D_intro_v4.html.
 */
export function ButterflyLogo() {
  return (
    <b className="logo">
      <svg
        width="44"
        height="40"
        viewBox="0 20 200 176"
        aria-hidden="true"
        style={{ verticalAlign: '-10px', marginRight: '8px' }}
      >
        <g className="w">
          <path
            d="M97 188C50 176 8 122 8 28C28 76 50 82 66 102C80 120 94 150 97 188Z"
            fill="#00A8A8"
          />
          <path
            d="M97 188C62 170 34 132 32 72C48 108 68 110 80 126C90 140 96 162 97 188Z"
            fill="#00D5D5"
          />
          <path
            d="M97 188C76 172 58 148 56 112C68 136 84 138 90 150C95 160 97 172 97 188Z"
            fill="#00FFFF"
          />
        </g>
        <g transform="matrix(-1 0 0 1 200 0)">
          <g className="w">
            <path
              d="M97 188C50 176 8 122 8 28C28 76 50 82 66 102C80 120 94 150 97 188Z"
              fill="#00A8A8"
            />
            <path
              d="M97 188C62 170 34 132 32 72C48 108 68 110 80 126C90 140 96 162 97 188Z"
              fill="#00D5D5"
            />
            <path
              d="M97 188C76 172 58 148 56 112C68 136 84 138 90 150C95 160 97 172 97 188Z"
              fill="#00FFFF"
            />
          </g>
        </g>
        <circle cx="103" cy="66" r="14" fill="#F0FFFF" />
        <path
          d="M100 86C116 100 110 124 104 140C99 156 102 172 100 192C86 164 84 140 91 122C97 108 100 100 100 86Z"
          fill="#F0FFFF"
        />
      </svg>
      VYRA
    </b>
  );
}
