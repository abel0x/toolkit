#!/usr/bin/env python3
"""Make patterns.json: numbers and addresses with the verdicts of other programs,
for the Sensitive Data Scanner and the IOC Extractor in tests/analysis-vectors.mjs.

    pip install python-stdnum phonenumbers base58 bech32
    python3 tests/fixtures/analysis/make_patterns.py

python-stdnum judges cards, IBANs and the numbers of people, phonenumbers gives
an example for each country, ipaddress reads addresses, and base58 and bech32
the addresses of coins. All numbers are made up at random.
"""
import ipaddress
import json
import os
import random
import re
import string

import base58
import bech32
import phonenumbers
from stdnum import iban, luhn, verhoeff
from stdnum.br import cpf
from stdnum.ca import sin
from stdnum.de import idnr
from stdnum.es import dni, nie
from stdnum.fr import nir
from stdnum.in_ import aadhaar
from stdnum.it import codicefiscale
from stdnum.nl import bsn
from stdnum.pl import pesel
from stdnum.tr import tckimlik

HERE = os.path.dirname(os.path.abspath(__file__))
pick = random.Random(20261230)
LETTERS = string.ascii_uppercase


def digits(count, first='123456789'):
    return pick.choice(first) + ''.join(pick.choice('0123456789') for _ in range(count - 1))


def search(make, valid, good, bad, limit=400000):
    """[number, verdict] pairs: "good" right ones and "bad" wrong ones."""
    found = {True: [], False: []}
    wanted = {True: good, False: bad}
    for _ in range(limit):
        number = make()
        verdict = bool(valid(number))
        if len(found[verdict]) < wanted[verdict]:
            found[verdict].append([number, verdict])
        if all(len(found[key]) == wanted[key] for key in found):
            return found[True] + found[False]
    raise SystemExit(f'Not enough numbers: {make.__name__} {len(found[True])} {len(found[False])}')


def italian():
    first = ''.join(pick.choice(LETTERS) for _ in range(6)) + digits(2) + pick.choice('ABCDEHLMPRST') + f'{pick.randint(1, 28):02d}' + pick.choice(LETTERS) + digits(3)
    return first + (codicefiscale.calc_check_digit(first) if pick.random() < 0.5 else pick.choice(LETTERS))


def french():
    first = f'{pick.randint(1, 2)}{pick.randint(0, 99):02d}{pick.randint(1, 12):02d}{pick.randint(1, 95):02d}{digits(3)}{digits(3)}'
    if first[5:7] == '20':
        first = first[:5] + pick.choice(['2A', '2B']) + first[7:]
    return first + (nir.calc_check_digits(first) if pick.random() < 0.5 else digits(2))


def german():
    first = digits(10)
    return first + (idnr.mod_11_10.calc_check_digit(first) if pick.random() < 0.7 else digits(1))


def spanish():
    if pick.random() < 0.5:
        first = digits(8, '0123456789')
        return first + pick.choice('TRWAGMYFPDXBNJZSQVHLCKE')
    return pick.choice('XYZ') + digits(7, '0123456789') + pick.choice('TRWAGMYFPDXBNJZSQVHLCKE')


def german_check(number):
    try:
        idnr.mod_11_10.validate(number)
        return True
    except Exception:  # pylint: disable=broad-except
        return False


def ibans():
    from stdnum import numdb
    pairs = []
    table = numdb.get('iban')
    for country in 'DE GB FR TR NL ES IT PL BR SA NO MT CH BE GR PT SE RO'.split():
        for _ in range(3):
            info = table.info(country + '00' + '0' * 30)[0][1]
            body = ''
            for count, kind in re.findall(r'(\d+)!([nac])', info['bban']):
                body += ''.join(pick.choice('0123456789' if kind == 'n' else LETTERS if kind == 'a' else '0123456789' + LETTERS) for _ in range(int(count)))
            good = country + iban.calc_check_digits(country + '00' + body) + body
            assert iban.is_valid(good, check_country=False), good
            pairs.append([good, True])
            at = pick.randrange(4, len(good))
            changed = good[:at] + ('1' if good[at] != '1' else '2') + good[at + 1:]
            pairs.append([changed, iban.is_valid(changed, check_country=False)])
    return pairs


def addresses():
    four = []
    six = []
    edges = ['0.0.0.0', '10.0.0.0', '100.64.0.0', '127.0.0.0', '169.254.0.0', '172.16.0.0', '172.32.0.0', '192.0.2.0', '192.168.0.0', '198.18.0.0', '198.20.0.0', '198.51.100.0', '203.0.113.0', '224.0.0.0', '240.0.0.0', '11.0.0.0', '100.128.0.0', '192.169.0.0']
    numbers = [int(ipaddress.IPv4Address(edge)) + step for edge in edges for step in (-1, 0, 1)] + [pick.getrandbits(32) for _ in range(100)]
    for number in numbers:
        if 0 <= number < 2 ** 32:
            address = ipaddress.IPv4Address(number)
            four.append([str(address), address.is_global and not address.is_multicast])
    for text in ['256.1.1.1', '1.2.3', '01.2.3.4', '1.2.3.4.5', '1.2.3.-4', '1..2.3', '', '1.2.3.4 ', '999.0.0.1']:
        four.append([text, None])
    texts = ['::', '::1', '2001:db8::1', '3fff::1', 'fe80::1', 'fec0::1', 'fc00::1', 'fdff::1', 'ff02::1', '2606:4700::1111', '2001:0DB8:0000:0000:0008:0800:200C:417A', '1:2:3:4:5:6:7::', '::2:3:4:5:6:7:8', '1::8', '64:ff9b::1.2.3.4', '4000::1', '2a00:1450:4001:81b::200e',
             ':::', '1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '12345::', 'g::1', '1:2:3:4:5:6:7:8::', '::1.2.3', '::1.2.3.256', '1.2.3.4::', ':1:2:3:4:5:6:7:8', '1:2:3:4:5:6:7:1.2.3.4', '::1:2:3:4:5:6:7:8', '1:', ':']
    for _ in range(300):
        groups = [pick.choice(['0', '0', '0', f'{pick.getrandbits(16):x}', f'{pick.getrandbits(8):04X}', '1']) for _ in range(8)]
        text = ':'.join(groups)
        if pick.random() < 0.3:
            text = ipaddress.IPv6Address(text).compressed
        if pick.random() < 0.2:
            at = pick.randrange(len(text))
            text = text[:at] + pick.choice(':0.f') + text[at + pick.choice([0, 1]):]
        texts.append(text)
    for text in texts:
        try:
            address = ipaddress.IPv6Address(text)
            if address.ipv4_mapped is not None:
                continue
            six.append([text, address.compressed])
        except ValueError:
            six.append([text, None])
    return four, six


def segwit(prefix, version, body):
    """The package knows only the check of BIP 173; from version 1 on BIP 350 has another constant."""
    data = [version] + bech32.convertbits(body, 8, 5)
    rest = bech32.bech32_polymod(bech32.bech32_hrp_expand(prefix) + data + [0] * 6) ^ (0x2bc830a3 if version else 1)
    address = prefix + '1' + ''.join(bech32.CHARSET[value] for value in data + [(rest >> 5 * (5 - at)) & 31 for at in range(6)])
    assert version or bech32.decode(prefix, address) == (0, list(body))
    return address


def coins():
    found = []
    for version, name in ((0, 'Bitcoin'), (5, 'Bitcoin'), (48, 'Litecoin'), (50, 'Litecoin'), (30, 'Dogecoin'), (65, 'Tron')):
        for step in range(8):
            body = pick.randbytes(20) if step or version else bytes(3) + pick.randbytes(17)
            good = base58.b58encode_check(bytes([version]) + body).decode()
            found.append([good, name])
            at = pick.randrange(1, len(good))
            changed = good[:at] + pick.choice([letter for letter in '23456789ABCabc' if letter != good[at]]) + good[at + 1:]
            try:
                base58.b58decode_check(changed)
            except ValueError:
                found.append([changed, None])
    for prefix, name in (('bc', 'Bitcoin'), ('ltc', 'Litecoin')):
        for version, size in ((0, 20), (0, 32), (1, 32)):
            for _ in range(4):
                good = segwit(prefix, version, pick.randbytes(size))
                found.append([good, name])
                at = pick.randrange(len(prefix) + 1, len(good))
                changed = good[:at] + pick.choice([letter for letter in 'qpzry9x8gf2' if letter != good[at]]) + good[at + 1:]
                found.append([changed, None])
    return found


def main():
    four, six = addresses()
    result = {
        'luhn': search(lambda: digits(pick.randint(12, 19)), luhn.is_valid, 40, 40),
        'verhoeff': search(lambda: digits(12, '23456789'), verhoeff.is_valid, 40, 40),
        'iban': ibans(),
        'ids': {
            'TR': search(lambda: digits(11), tckimlik.is_valid, 40, 40),
            'PL': search(lambda: digits(2) + f'{pick.randint(1, 12):02d}{pick.randint(1, 28):02d}' + digits(5), pesel.is_valid, 40, 40),
            'BR': search(lambda: cpf.format(digits(11)), cpf.is_valid, 40, 40),
            'ES': search(spanish, lambda number: nie.is_valid(number) if number[0] in 'XYZ' else dni.is_valid(number), 40, 40),
            'IT': search(italian, codicefiscale.is_valid, 40, 40),
            'FR': search(french, nir.is_valid, 40, 40),
            'IN': search(lambda: digits(12, '23456789'), aadhaar.is_valid, 40, 40),
            'DE': search(german, german_check, 40, 40),
            'CA': search(lambda: digits(9, '12345679'), sin.is_valid, 40, 40),
            'NL': search(lambda: digits(9), bsn.is_valid, 40, 40),
        },
        'phones': [phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.INTERNATIONAL) for number in (phonenumbers.example_number_for_type(region, phonenumbers.PhoneNumberType.MOBILE) for region in sorted(phonenumbers.SUPPORTED_REGIONS)) if number],
        'ipv4': four, 'ipv6': six, 'coins': coins(),
    }
    with open(os.path.join(HERE, 'patterns.json'), 'w', encoding='utf-8') as handle:
        handle.write('{\n' + ',\n'.join(f'{json.dumps(key)}: {json.dumps(value)}' for key, value in result.items()) + '\n}\n')
    print({key: len(value) for key, value in result.items()})


if __name__ == '__main__':
    main()
