/**
 * What is said in the recordings of scripts/soniox-real.ts: read sentences of the FLEURS set (Google, CC BY 4.0), by the
 * checksum of each file, with the text its readers were given.
 */
export const SPEECH = {
  ko: {
    tag: "ko-KR",
    name: "Korean (South Korea)",
    set: "ko_kr",
    sentences: [
      {
        file: "10171268745771502507.wav",
        sha256: "90f4ab01258b2cc1004c2eb2323d87e9cd22e2ca9997b4b4bd2bea26a1dbb4ce",
        text: "가나안에는 큰 숲이 없었기 때문에 나무가 무척 비쌌다.",
      },
      {
        file: "7431612498883928122.wav",
        sha256: "312d6ea7a9c0d4d24febcecc49f488fe2c320e272ad5c55f144081c222646d4a",
        text: "경찰은 시체가 하루 정도 있었던 것으로 보인다고 말했습니다.",
      },
    ],
  },
  en: {
    tag: "en-US",
    name: "English (United States)",
    set: "en_us",
    sentences: [
      {
        file: "12428655597216442259.wav",
        sha256: "ebc23a1ac51abc8c0cbea8411d3852b87b905b5b0412e997ff229f254c02a168",
        text: "There were no large forests in the land of Canaan, so wood was extremely expensive.",
      },
      {
        file: "14595151361585873501.wav",
        sha256: "ead2e4b86adbfa21642810890924d48227f47ff2323f34902cd5662ccff52cc4",
        text: "Then, Lakkha Singh took the lead in singing the bhajans.",
      },
    ],
  },
} as const;
