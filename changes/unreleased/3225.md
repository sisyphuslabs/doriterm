### Terminal

- A file over 8 MB pasted or dropped into a terminal is no longer refused. A file already on the terminal's machine is
  pasted as its path, with nothing sent. One that another machine of your mesh holds stays there, and the terminal gets
  a `doriterm://file/` reference that an agent fetches with the Doriterm skill. One that only this device holds (a phone
  photo, a browser) is sent in parts, up to 1 GB, with its progress shown. (#3224)
