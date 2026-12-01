import { cookies } from 'next/headers'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'
import { cartInclude, toCartView, type CartFull } from '@/lib/serialize'
import { MAX_QTY_PER_ITEM } from '@/lib/constants'
import { ApiError } from '@/lib/api'

export const CART_COOKIE = 'velora_cart'
const CART_COOKIE_MAX_AGE = 60 * 60 * 24 * 30 // 30 days

/**
 * Resolves the active cart for the current request:
 * - logged-in users get their account cart
 * - guests get a cookie-bound session cart
 * - on login, a guest cart is merged into (or claimed by) the account cart
 */
export async function resolveCart(): Promise<CartFull> {
  const store = await cookies()
  const user = await getSessionUser()
  const token = store.get(CART_COOKIE)?.value

  if (user) {
    let userCart = await db.cart.findUnique({ where: { userId: user.id }, include: cartInclude })
    const guestCart = token
      ? await db.cart.findUnique({ where: { sessionToken: token }, include: cartInclude })
      : null

    if (guestCart && guestCart.userId === null && guestCart.items.length > 0) {
      if (userCart) {
        // merge guest items into the account cart
        for (const gi of guestCart.items) {
          const existing = userCart.items.find((i) => i.inventoryItemId === gi.inventoryItemId)
          const stock = gi.inventoryItem.stock
          if (existing) {
            await db.cartItem.update({
              where: { id: existing.id },
              data: { quantity: Math.max(1, Math.min(MAX_QTY_PER_ITEM, Math.min(stock, existing.quantity + gi.quantity))) },
            })
          } else {
            await db.cartItem.create({
              data: {
                cartId: userCart.id,
                inventoryItemId: gi.inventoryItemId,
                quantity: Math.min(MAX_QTY_PER_ITEM, Math.min(stock, gi.quantity)),
                unitPriceCents: gi.unitPriceCents,
              },
            })
          }
        }
        await db.cart.delete({ where: { id: guestCart.id } })
        store.delete(CART_COOKIE)
        userCart = await db.cart.findUnique({ where: { userId: user.id }, include: cartInclude })
      } else {
        // claim the guest cart for the account
        await db.cart.update({
          where: { id: guestCart.id },
          data: { userId: user.id, sessionToken: null },
        })
        store.delete(CART_COOKIE)
        userCart = await db.cart.findUnique({ where: { userId: user.id }, include: cartInclude })
      }
    } else if (guestCart && guestCart.userId === null) {
      await db.cart.delete({ where: { id: guestCart.id } }).catch(() => undefined)
      store.delete(CART_COOKIE)
    }

    if (!userCart) {
      userCart = await db.cart.create({ data: { userId: user.id }, include: cartInclude })
    }
    return userCart
  }

  // guest flow
  if (token) {
    const existing = await db.cart.findUnique({ where: { sessionToken: token }, include: cartInclude })
    if (existing && existing.userId === null) return existing
  }

  const newToken = crypto.randomUUID()
  const cart = await db.cart.create({ data: { sessionToken: newToken }, include: cartInclude })
  store.set(CART_COOKIE, newToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: CART_COOKIE_MAX_AGE,
  })
  return cart
}

export async function getCartView() {
  const cart = await resolveCart()
  return toCartView(cart)
}

/** Adds an inventory item to the current cart, validating live stock. */
export async function addToCart(inventoryItemId: string, quantity: number) {
  const cart = await resolveCart()
  const inv = await db.inventoryItem.findUnique({
    where: { id: inventoryItemId },
    include: { variant: { include: { product: { select: { status: true, name: true } } } } },
  })
  if (!inv || inv.variant.product.status !== 'ACTIVE') {
    throw new ApiError(404, 'That product variant does not exist.')
  }
  if (inv.stock <= 0) {
    throw new ApiError(409, `${inv.variant.product.name} (${inv.variant.colorName}, ${inv.size}) is sold out.`)
  }

  const existing = cart.items.find((i) => i.inventoryItemId === inv.id)
  const desiredQty = (existing?.quantity ?? 0) + quantity
  if (desiredQty > Math.min(MAX_QTY_PER_ITEM, inv.stock)) {
    throw new ApiError(
      409,
      `Only ${Math.min(MAX_QTY_PER_ITEM, inv.stock)} left of ${inv.variant.product.name} (${inv.variant.colorName}, ${inv.size}).`
    )
  }

  if (existing) {
    await db.cartItem.update({
      where: { id: existing.id },
      data: { quantity: desiredQty },
    })
  } else {
    const product = await db.product.findUnique({ where: { id: inv.variant.productId }, select: { effectivePriceCents: true } })
    await db.cartItem.create({
      data: {
        cartId: cart.id,
        inventoryItemId: inv.id,
        quantity: desiredQty,
        unitPriceCents: inv.priceCents ?? product?.effectivePriceCents ?? 0,
      },
    })
  }
  return getCartView()
}
